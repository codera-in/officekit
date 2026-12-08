"""Deterministic invoice arithmetic and library-scoped business operations."""

import calendar
import copy
import csv
import hashlib
import io
import json
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP, localcontext
from types import MappingProxyType

from .models import MAX_SHIP_TO, Business, Client, Currency, Discount, Draft, Item, Line, Numbering, Schedule, TaxProfile, Template, new_id

MAX_CSV_BYTES = 10 * 1024 * 1024
PROFORMA_VALID_DAYS = 30
UNCATEGORISED = "Uncategorised"


@dataclass(frozen=True)
class KindRule:
    """Per-kind behaviour (contract INV 1.3.0; approved table in docs/ui-research/2026-12-08-tools-batch-1.md §2)."""
    title: str
    second_date: str | None
    shows_prices: bool
    payable: bool
    acceptable: bool
    in_revenue: str  # yes | no | standalone (receipts not made from a payment) | reduces (credit notes)
    conversions: frozenset
    party_role: str  # client | supplier | any
    party_label: str
    fields: frozenset  # optional draft fields this kind may send; "line.<name>" for line fields
    payment_details: bool
    issued_paid: bool  # issued already paid in full (receipts): status Paid, no payment edges


def _rule(title, second_date, *, prices=True, payable=False, acceptable=False, revenue="no", conversions=(), role="client", party="Bill to", fields=(), payment_details=False, issued_paid=False):
    return KindRule(title, second_date, prices, payable, acceptable, revenue, frozenset(conversions), role, party, frozenset(fields), payment_details, issued_paid)


def prefix_field(kind: str) -> str:
    """The ``Numbering`` field that holds this kind's number prefix."""
    return f"{kind}_prefix"


LEGACY_DATES = ("due_date", "valid_until")
QUOTE_CONVERSIONS = ("full", "deposit", "balance", "proforma")
KIND_RULES = MappingProxyType({
    "invoice": _rule("INVOICE", "due_date", payable=True, revenue="yes", conversions=("receipt", "packing_slip"), fields=LEGACY_DATES, payment_details=True),
    "quote": _rule("QUOTE", "valid_until", acceptable=True, conversions=QUOTE_CONVERSIONS, fields=LEGACY_DATES, payment_details=True),
    "estimate": _rule("ESTIMATE", "valid_until", acceptable=True, conversions=QUOTE_CONVERSIONS, fields=LEGACY_DATES, payment_details=True),
    "proforma": _rule("PROFORMA INVOICE", "valid_until", conversions=("invoice",), fields=("valid_until",), payment_details=True),
    "receipt": _rule("RECEIPT", "paid_on", revenue="standalone", party="Received from", fields=("paid_on", "payment_method_label"), issued_paid=True),
    "credit_note": _rule("CREDIT NOTE", None, revenue="reduces", party="Credit to", fields=("source_document_id", "reason")),
    "purchase_order": _rule("PURCHASE ORDER", "deliver_by", conversions=("packing_slip",), role="supplier", party="Supplier", fields=("deliver_by",)),
    "packing_slip": _rule("PACKING SLIP", "ship_date", prices=False, role="any", party="Customer", fields=("source_document_id", "ship_to", "ship_date", "line.ordered_quantity")),
    "expense_report": _rule("EXPENSE REPORT", "period", role="any", party="Submitted to", fields=("period_start", "period_end", "reimbursed", "line.category")),
})
# Kind-checked draft fields and the value that means "not sent".
KIND_FIELD_DEFAULTS = MappingProxyType({"due_date": None, "valid_until": None, "source_document_id": None, "reason": "", "ship_to": "", "ship_date": None, "deliver_by": None, "paid_on": None, "payment_method_label": "", "period_start": None, "period_end": None, "reimbursed": False})
LINE_KIND_FIELD_DEFAULTS = MappingProxyType({"category": "", "ordered_quantity": None})
PACKING_SLIP_SOURCES = frozenset({"invoice", "purchase_order"})
ROLE_MESSAGES = MappingProxyType({"client": "Choose a contact marked as a client for this document.", "supplier": "Choose a contact marked as a supplier for a purchase order."})


class InvoiceError(ValueError):
    def __init__(self, code, message, status=422):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def fail(code, message, status=422):
    raise InvoiceError(code, message, status)


def amount(value, precision):
    return Decimal(value).quantize(Decimal(1).scaleb(-precision), rounding=ROUND_HALF_UP)


def money(value, precision):
    return format(amount(value, precision), f".{precision}f")


def calculate_totals(lines, currency, taxes, discount):
    """Allocate discounts in minor units and round visible tax components once."""
    precision = currency.precision
    with localcontext() as context:
        context.prec = 60
        raw = [amount(Decimal(line.quantity) * Decimal(line.rate), precision) for line in lines]
        subtotal = sum(raw, Decimal(0))
        reduction = Decimal(0)
        if discount.kind == "percent":
            reduction = amount(subtotal * Decimal(discount.value) / 100, precision)
        elif discount.kind == "fixed":
            reduction = amount(discount.value, precision)
        if reduction > subtotal:
            fail("DISCOUNT_EXCEEDS_TOTAL", "The discount exceeds the invoice subtotal.")
        allocated = [amount(reduction * value / subtotal, precision) if subtotal else Decimal(0) for value in raw]
        # Largest line absorbs the bounded allocation residual; other lines cannot go negative.
        index = max(range(len(raw)), key=raw.__getitem__)
        allocated[index] += reduction - sum(allocated)
        result_lines = []
        tax_totals = [Decimal(0) for _ in taxes.rows]
        net_total = Decimal(0)
        for index, (line, gross, allocated_discount) in enumerate(zip(lines, raw, allocated)):
            discounted = gross - allocated_discount
            factors = []
            accumulated = Decimal(0)
            for tax in taxes.rows:
                factor = Decimal(tax.rate) / 100 * (1 + accumulated if tax.mode == "compound" else 1)
                factors.append(factor)
                accumulated += factor
            taxable = not line.tax_exempt and bool(taxes.rows)
            net = amount(discounted / (1 + accumulated), precision) if taxes.inclusive and taxable else discounted
            line_taxes = [amount(net * factor, precision) if taxable else Decimal(0) for factor in factors]
            if taxes.inclusive and taxable:
                line_taxes[-1] += discounted - net - sum(line_taxes)
            total = net + sum(line_taxes)
            if total > Decimal("1000000000000000"):
                fail("AMOUNT_TOO_LARGE", "The calculated invoice exceeds the supported amount.")
            net_total += net
            tax_totals = [a + b for a, b in zip(tax_totals, line_taxes)]
            result_lines.append({"net": money(net, precision), "discount": money(allocated_discount, precision), "taxes": [money(value, precision) for value in line_taxes], "total": money(total, precision)})
        total = net_total + sum(tax_totals)
        if total > Decimal("1000000000000000"):
            fail("AMOUNT_TOO_LARGE", "The calculated invoice exceeds the supported amount.")
        return {"subtotal": money(subtotal, precision), "discount": money(reduction, precision), "net": money(net_total, precision), "taxes": [{**tax.model_dump(), "amount": money(value, precision)} for tax, value in zip(taxes.rows, tax_totals)], "total": money(total, precision), "lines": result_lines}


def next_occurrence(anchor, frequency, index):
    if frequency == "weekly":
        return anchor + timedelta(days=index * 7)
    step = {"monthly": 1, "quarterly": 3, "yearly": 12}[frequency] * index
    year, month = divmod(anchor.year * 12 + anchor.month - 1 + step, 12)
    return date(year, month + 1, min(anchor.day, calendar.monthrange(year, month + 1)[1]))


def get_record(state, collection, identifier):
    try:
        return state[collection][identifier]
    except KeyError:
        fail("NOT_FOUND", "The requested invoice record is unavailable.", 404)


def configuration(business, collection, identifier, default_field):
    selected = identifier or business[default_field]
    for value in business[collection]:
        if value["id"] == selected:
            return copy.deepcopy(value)
    fail("CONFIGURATION_UNAVAILABLE", "Choose configuration belonging to this business profile.")


def check_kind_fields(draft):
    """A kind-specific field sent for another kind is 422 field_not_allowed_for_kind."""
    allowed = KIND_RULES[draft.kind].fields
    sent = {name for name, empty in KIND_FIELD_DEFAULTS.items() if getattr(draft, name) != empty}
    sent |= {"line." + name for line in draft.lines for name, empty in LINE_KIND_FIELD_DEFAULTS.items() if getattr(line, name) != empty}
    if not sent <= allowed:
        fail("field_not_allowed_for_kind", "A field was sent that this document type does not use.")


def conversion_payload(payload):
    """Conversions stored by contract 1.2.1 used `source_quote_id` and had no `payment_id`."""
    result = dict(payload)
    if "source_quote_id" in result:
        result["source_document_id"] = result.pop("source_quote_id")
    result.setdefault("payment_id", None)
    return result


def category_subtotals(lines, line_totals, precision):
    """Expense report subtotals per line category, in line order (printed and shown in the editor)."""
    subtotals = {}
    for line, totals in zip(lines, line_totals):
        category = line.get("category") or UNCATEGORISED
        subtotals[category] = subtotals.get(category, Decimal(0)) + Decimal(totals["total"])
    return [{"category": category, "total": money(value, precision)} for category, value in subtotals.items()]


def credited_of(document):
    return Decimal(document.get("credited", "0"))


def rebalance(document):
    """Balance is total minus issued credit notes minus payments (contract 1.3.0)."""
    document["balance"] = money(Decimal(document["totals"]["total"]) - credited_of(document) - Decimal(document["paid"]), document["currency"]["precision"])


class InvoiceService:
    def __init__(self, libraries, today=date.today, now=None):
        self.libraries, self.today = libraries, today
        self.now = now or (lambda: datetime.now(timezone.utc).isoformat())

    def _meta(self, state, previous=None):
        now = self.now()
        return {"id": previous["id"] if previous else new_id(), "created_at": previous["created_at"] if previous else now, "updated_at": now, "library_revision": state["revision"] + 1}

    def _document(self, state, draft, previous=None):
        business = copy.deepcopy(get_record(state, "businesses", draft.business_id))
        client = copy.deepcopy(get_record(state, "clients", draft.client_id))
        if client["business_id"] != draft.business_id:
            fail("PROFILE_MISMATCH", "The client belongs to another business profile.")
        check_kind_fields(draft)
        rule = KIND_RULES[draft.kind]
        if rule.party_role != "any" and rule.party_role not in client.get("roles", ["client"]):
            fail("contact_role_mismatch", ROLE_MESSAGES[rule.party_role])
        source_number = ""
        if draft.source_document_id:
            source = get_record(state, "documents", draft.source_document_id)
            if source["business_id"] != draft.business_id:
                fail("PROFILE_MISMATCH", "The source document belongs to another business profile.")
            if draft.kind == "packing_slip" and source["kind"] not in PACKING_SLIP_SOURCES:
                fail("conversion_not_allowed", "A packing slip can only follow an invoice or a purchase order.")
            source_number = source["number"]
        elif draft.kind == "credit_note":
            fail("source_required", "Choose the issued invoice this credit note is for.")
        for line in draft.lines:
            if line.item_id and get_record(state, "items", line.item_id)["business_id"] != draft.business_id:
                fail("PROFILE_MISMATCH", "The item belongs to another business profile.")
        currency = draft.currency_override.model_dump() if draft.currency_override else configuration(business, "currencies", draft.currency_id, "default_currency_id")
        taxes = draft.tax_override.model_dump() if draft.tax_override else configuration(business, "tax_profiles", draft.tax_profile_id or client["tax_profile_id"], "default_tax_profile_id")
        template = draft.template_override.model_dump() if draft.template_override else configuration(business, "templates", draft.template_id, "default_template_id")
        methods = [method for method in business["payment_methods"] if method["enabled"] and (draft.payment_method_ids is None or method["id"] in draft.payment_method_ids)]
        if draft.payment_method_ids and len(methods) != len(set(draft.payment_method_ids)):
            fail("PAYMENT_METHOD_UNAVAILABLE", "Choose enabled payment methods from this profile.")
        totals = calculate_totals(draft.lines, Currency.model_validate(currency), TaxProfile.model_validate(taxes), draft.discount)
        if draft.kind == "expense_report":
            totals["categories"] = category_subtotals([line.model_dump() for line in draft.lines], totals["lines"], currency["precision"])
        return {**self._meta(state, previous), "business_id": draft.business_id, "kind": draft.kind, "state": "draft", "status": "Draft", "number": "DRAFT", "draft": draft.model_dump(mode="json"), "business": Business.model_validate({key: value for key, value in business.items() if key in Business.model_fields}).model_dump(mode="json"), "client": Client.model_validate({key: value for key, value in client.items() if key in Client.model_fields}).model_dump(mode="json"), "currency": currency, "tax_profile": taxes, "template": template, "payment_methods": methods, "totals": totals, "paid": money(0, currency["precision"]), "balance": totals["total"], "credited": money(0, currency["precision"]), "source_number": source_number, "source_payment_id": None, "source_quote_id": None, "allocation_kind": None, "recurrence_key": None, "reason": ""}

    def status(self, document):
        result = copy.deepcopy(document)
        # Records written by contract 1.2.1 lack the 1.3.0 keys; they read with defaults and are never rewritten for it.
        result.setdefault("credited", money(0, result["currency"]["precision"]))
        result.setdefault("source_number", "")
        result.setdefault("source_payment_id", None)
        state, rule = result["state"], KIND_RULES[result["kind"]]
        if state in {"draft", "void", "accepted", "declined"}:
            result["status"] = state.title()
        elif rule.issued_paid:
            result["status"] = "Paid"
        elif not rule.payable:
            result["status"] = "Expired" if result["draft"]["valid_until"] and result["draft"]["valid_until"] < self.today().isoformat() else "Issued"
        elif Decimal(result["balance"]) == 0:
            result["status"] = "Credited" if credited_of(result) and not Decimal(result["paid"]) else "Paid"
        elif result["draft"]["due_date"] and result["draft"]["due_date"] < self.today().isoformat():
            result["status"] = "Overdue"
        else:
            result["status"] = "Partially paid" if Decimal(result["paid"]) else "Issued"
        return result

    def record(self, library_id, collection, identifier):
        value = get_record(self.libraries.get(library_id).read(), collection, identifier)
        return self.status(value) if collection == "documents" else value

    def page(self, library_id, collection, business_id=None, search="", status=None, kind=None, start=None, end=None, sort="date", order="desc", limit=50, cursor=None):
        state = self.libraries.get(library_id).read()
        records = list(state[collection].values())
        if collection == "documents":
            records = [self.status(record) for record in records]
        records = [record for record in records if (not business_id or record.get("business_id", record["id"]) == business_id) and (not search or search.casefold() in json.dumps(record, ensure_ascii=False).casefold()) and (not status or record.get("status") == status) and (not kind or record.get("kind") == kind) and (not start or record.get("draft", {}).get("issue_date", "") >= start) and (not end or record.get("draft", {}).get("issue_date", "") <= end)]
        records.sort(key=lambda record: (Decimal(record.get("totals", {}).get("total", "0")) if sort == "amount" else record.get("draft", {}).get("issue_date", record["created_at"]), record["id"]), reverse=order == "desc")
        offset = 0
        if cursor:
            try:
                offset = int(cursor)
                if offset < 0:
                    raise ValueError
            except ValueError:
                fail("INVALID_CURSOR", "The page cursor is invalid.")
        return {"items": records[offset:offset + limit], "next_cursor": str(offset + limit) if offset + limit < len(records) else None}

    def save(self, library_id, collection, body, identifier=None):
        event = {"action": f"{collection}_{'updated' if identifier else 'created'}"}

        def mutate(state):
            previous = get_record(state, collection, identifier) if identifier else None
            data = body.model_dump(mode="json", exclude={"expected_revision", "source_draft_id"})
            if collection == "documents":
                if previous and previous["state"] != "draft":
                    fail("ISSUED_DOCUMENT", "Issued documents cannot be edited. Duplicate as a draft instead.", 409)
                value = self._document(state, Draft.model_validate(data), previous)
                if previous:
                    for key in ("source_quote_id", "allocation_kind", "recurrence_key"):
                        value[key] = previous[key]
            else:
                if collection != "businesses":
                    business = get_record(state, "businesses", data["business_id"])
                    if previous and previous["business_id"] != data["business_id"]:
                        fail("PROFILE_MISMATCH", "A saved record cannot move to another profile.")
                    if collection == "clients" and data["tax_profile_id"]:
                        configuration(business, "tax_profiles", data["tax_profile_id"], "default_tax_profile_id")
                    if collection == "schedules":
                        self._document(state, Draft.model_validate(data["draft"]))
                value = {**data, **self._meta(state, previous)}
            state[collection][value["id"]] = value
            event["business_id"] = value["id"] if collection == "businesses" else value["business_id"]
            if collection == "documents":
                event["document_id"] = value["id"]
            return copy.deepcopy(value)
        return self.libraries.get(library_id).transaction(body.expected_revision, mutate, event=event)

    def transition(self, library_id, identifier, body):
        repository = self.libraries.get(library_id)
        event = {"action": "document_" + body.action, "document_id": identifier}

        def mutate(state):
            document = get_record(state, "documents", identifier)
            event["business_id"] = document["business_id"]
            current, action, rule = document["state"], body.action, KIND_RULES[document["kind"]]
            allowed = (action == "issue" and current == "draft") or (action in {"accept", "decline"} and current == "issued" and rule.acceptable) or (action == "void" and current in {"issued", "accepted", "declined"})
            if not allowed:
                fail("INVALID_TRANSITION", "This document state does not permit that action.", 409)
            if action == "void" and rule.payable and Decimal(document["paid"]):
                fail("PAYMENT_EXISTS", "Correct recorded payments before voiding this invoice.", 409)
            if action == "void" and credited_of(document):
                fail("CREDIT_EXISTS", "Void the credit notes for this invoice before voiding it.", 409)
            if action == "void" and document["kind"] == "credit_note":
                self._credit(state, document, -1)
            if action == "issue":
                if document["kind"] == "credit_note":
                    self._credit(state, document, 1)
                if rule.issued_paid:
                    # Receipts are issued already paid; there are no payment edges.
                    document["draft"]["paid_on"] = document["draft"]["paid_on"] or document["draft"]["issue_date"]
                    document["paid"], document["balance"] = document["totals"]["total"], money(0, document["currency"]["precision"])
                self._number(state, document, body.number)
            document["state"] = {"issue": "issued", "accept": "accepted", "decline": "declined", "void": "void"}[action]
            document["reason"] = body.reason
            document.update(self._meta(state, document))
            state["documents"][identifier] = self.status(document)
            if action == "issue":
                from .pdf import render_pdf
                render_pdf(state["documents"][identifier], repository)
            return copy.deepcopy(state["documents"][identifier])
        result = repository.transaction(body.expected_revision, mutate, event=event)
        if body.action == "issue":
            try:
                return self.archive(library_id, identifier, result["library_revision"])
            except (InvoiceError, OSError, ValueError):
                # Financial issue is already committed. Preserve its identity and retry only archival.
                return result
        return result

    def _number(self, state, document, manual=None):
        business = get_record(state, "businesses", document["business_id"])
        # Validating fills the 1.3.0 prefixes a 1.2.1 business never stored, so no kind can miss a prefix.
        policy = Numbering.model_validate(business["numbering"])
        year = document["draft"]["issue_date"][:4]
        prefix = getattr(policy, prefix_field(document["kind"])) + (year + "-" if policy.reset == "yearly" else "")
        existing = [value["number"] for value in state["documents"].values() if value["business_id"] == document["business_id"] and value["kind"] == document["kind"] and value["state"] != "draft"]
        counter = policy.next_counter
        number = manual or prefix + str(counter).zfill(policy.padding)
        while not manual and number in existing:
            counter += 1
            number = prefix + str(counter).zfill(policy.padding)
        if number in existing or counter > 999999999:
            fail("NUMBER_CONFLICT", "The invoice number is already used or the counter is exhausted.", 409)
        document["number"] = number
        document["archive_status"] = "pending"
        document["archive_message"] = "The invoice is issued; its PDF archive is pending."

    def _credit(self, state, note, direction):
        """Apply (+1, at issue) or release (-1, at void) a credit note under the library revision."""
        source = state["documents"].get(note["draft"]["source_document_id"])
        if direction > 0 and (not source or source["business_id"] != note["business_id"] or source["kind"] != "invoice" or source["state"] != "issued" or source["currency"] != note["currency"]):
            fail("source_not_issued_invoice", "A credit note applies to an issued invoice in the same currency.", 409)
        value = Decimal(note["totals"]["total"])
        if direction > 0 and value > Decimal(source["balance"]):
            fail("credit_exceeds_balance", "The credit note exceeds the invoice balance.", 409)
        source["credited"] = money(credited_of(source) + direction * value, source["currency"]["precision"])
        rebalance(source)
        source.update(self._meta(state, source))
        note["source_number"] = source["number"]

    def archive(self, library_id, identifier, expected_revision):
        from .pdf import render_pdf
        repository = self.libraries.get(library_id)
        state = repository.read()
        if state["revision"] != expected_revision:
            fail("REVISION_CONFLICT", "The invoice library changed. Reload before continuing.", 409)
        document = get_record(state, "documents", identifier)
        if document["state"] == "draft":
            fail("DRAFT_ARCHIVE", "Issue the document before archiving its PDF.", 409)
        if document.get("archive_status") == "ready":
            return self.status(document)
        repository.archive_document(identifier, document["draft"]["issue_date"], render_pdf(document, repository))

        def mutate(current):
            document = get_record(current, "documents", identifier)
            document.update(archive_status="ready", archive_message="")
            document.update(self._meta(current, document))
            return self.status(document)
        return repository.transaction(expected_revision, mutate, event={"action": "document_archived", "document_id": identifier, "business_id": document["business_id"]})

    def _payment(self, state, document, body):
        payload = body.model_dump(mode="json", exclude={"expected_revision"})
        existing = [entry for entry in state["payments"].values() if entry["idempotency_key"] == body.idempotency_key]
        if existing:
            if any(existing[0][key] != payload[key] for key in payload) or existing[0]["document_id"] != document["id"]:
                fail("IDEMPOTENCY_CONFLICT", "That request key belongs to another payment.", 409)
            return existing[0]
        precision = document["currency"]["precision"]
        value = Decimal(body.amount)
        if value != amount(value, precision):
            fail("CURRENCY_PRECISION", "The payment has more decimal places than this currency supports.")
        if not KIND_RULES[document["kind"]].payable:
            fail("not_payable", "This document type does not take payments.", 409)
        if document["state"] != "issued" or value > Decimal(document["balance"]):
            fail("PAYMENT_STATE", "The payment exceeds the balance or this document cannot receive payments.", 409)
        entry = {**payload, **self._meta(state), "document_id": document["id"], "reversal_of": None, "reason": ""}
        state["payments"][entry["id"]] = entry
        document["paid"] = money(Decimal(document["paid"]) + value, precision)
        rebalance(document)
        document.update(self._meta(state, document))
        return entry

    def payment(self, library_id, identifier, body, correction=False):
        event = {"action": "payment_corrected" if correction else "payment_recorded", "document_id": identifier}

        def mutate(state):
            document = get_record(state, "documents", identifier)
            event["business_id"] = document["business_id"]
            if correction:
                original = get_record(state, "payments", body.payment_id)
                if original["document_id"] != identifier or original["reversal_of"] or any(entry["reversal_of"] == original["id"] for entry in state["payments"].values()):
                    fail("PAYMENT_CORRECTED", "That payment is unrelated or has already been corrected.", 409)
                reversal = {**original, **self._meta(state), "amount": str(-Decimal(original["amount"])), "reversal_of": original["id"], "reason": body.reason, "idempotency_key": new_id()}
                state["payments"][reversal["id"]] = reversal
                precision = document["currency"]["precision"]
                document["paid"] = money(Decimal(document["paid"]) - Decimal(original["amount"]), precision)
                rebalance(document)
                if body.replacement:
                    self._payment(state, document, body.replacement)
            else:
                self._payment(state, document, body)
            document.update(self._meta(state, document))
            return {"document": self.status(document), "payments": [entry for entry in state["payments"].values() if entry["document_id"] == identifier]}
        return self.libraries.get(library_id).transaction(body.expected_revision, mutate, event=event)

    def payments(self, library_id, identifier):
        state = self.libraries.get(library_id).read()
        get_record(state, "documents", identifier)
        return {"items": [entry for entry in state["payments"].values() if entry["document_id"] == identifier], "next_cursor": None}

    def convert(self, library_id, body):
        repository = self.libraries.get(library_id)
        event = {"action": "document_converted", "document_id": body.source_document_id}
        builders = {"full": self._allocate, "deposit": self._allocate, "balance": self._allocate, "proforma": self._full_copy, "invoice": self._full_copy, "receipt": self._receipt, "packing_slip": self._packing_slip}

        def mutate(state):
            payload = body.model_dump(mode="json", exclude={"expected_revision"})
            existing = state["conversions"].get(body.idempotency_key)
            if existing:
                if conversion_payload(existing["payload"]) != payload:
                    fail("IDEMPOTENCY_CONFLICT", "That request key belongs to another conversion.", 409)
                return {"documents": [self.status(get_record(state, "documents", key)) for key in existing["document_ids"]]}
            source = get_record(state, "documents", body.source_document_id)
            event.update(business_id=source["business_id"], action=source["kind"] + "_converted")
            if body.kind not in KIND_RULES[source["kind"]].conversions:
                fail("conversion_not_allowed", "That document cannot become the requested type.")
            document = builders[body.kind](state, source, body)
            if document["state"] == "issued":
                from .pdf import render_pdf
                render_pdf(document, repository)
            state["documents"][document["id"]] = document
            state["conversions"][body.idempotency_key] = {"payload": payload, "document_ids": [document["id"]]}
            return {"documents": [self.status(document)]}
        result = repository.transaction(body.expected_revision, mutate, event=event)
        created = result["documents"][0]
        if created["archive_status"] != "pending":
            return result
        try:
            archived = self.archive(library_id, created["id"], result["library_revision"])
        except (InvoiceError, OSError, ValueError):
            # The receipt is already issued; only its archive is retried later.
            return result
        return {"documents": [archived], "library_revision": archived["library_revision"]}

    def _derived(self, state, source, kind, **draft):
        """A new document copied from `source`, with every kind-checked field reset before `draft` applies."""
        precision = source["currency"]["precision"]
        document = copy.deepcopy(source)
        document.update(self._meta(state))
        document.update({"kind": kind, "state": "draft", "status": "Draft", "number": "DRAFT", "paid": money(0, precision), "balance": source["totals"]["total"], "credited": money(0, precision), "source_number": source["number"], "source_payment_id": None, "source_quote_id": source["id"], "allocation_kind": None, "recurrence_key": None, "reason": "", "archive_status": "none", "archive_message": ""})
        document["draft"].update({**KIND_FIELD_DEFAULTS, "kind": kind, "issue_date": self.today().isoformat(), **draft})
        return document

    def _recalculated(self, document, lines):
        document["draft"]["lines"] = [line.model_dump(mode="json") for line in lines]
        document["totals"] = calculate_totals(lines, Currency.model_validate(document["currency"]), TaxProfile.model_validate(document["tax_profile"]), Discount())
        document["balance"] = document["totals"]["total"]

    def _due(self, source):
        return (self.today() + timedelta(days=source["client"]["terms_days"])).isoformat()

    def _full_copy(self, state, source, body):
        """Quote → proforma (accepted quote) and proforma → invoice (issued proforma), each once."""
        if body.kind == "proforma" and source["state"] != "accepted":
            fail("QUOTE_NOT_ACCEPTED", "Accept the quote before converting it.", 409)
        if body.kind == "invoice" and source["state"] != "issued":
            fail("INVALID_TRANSITION", "Issue the proforma invoice before converting it.", 409)
        if any(entry.get("source_quote_id") == source["id"] and entry["state"] != "void" for entry in state["documents"].values()):
            fail("ALLOCATION_CONFLICT", "This document has already been converted.", 409)
        dates = {"valid_until": (self.today() + timedelta(days=PROFORMA_VALID_DAYS)).isoformat()} if body.kind == "proforma" else {"due_date": self._due(source)}
        document = self._derived(state, source, body.kind, **dates)
        document["allocation_kind"] = "full"
        return document

    def _receipt(self, state, source, body):
        """An issued receipt for one payment of an invoice; a repeat returns the receipt already made."""
        payment = state["payments"].get(body.payment_id)
        if not payment or payment["document_id"] != source["id"] or payment["reversal_of"] or any(entry["reversal_of"] == payment["id"] for entry in state["payments"].values()):
            fail("PAYMENT_UNAVAILABLE", "Choose a recorded, uncorrected payment of this invoice.", 409)
        for document in state["documents"].values():
            if document.get("source_payment_id") == payment["id"] and document["state"] != "void":
                return document
        no_tax = TaxProfile().model_dump(mode="json")
        document = self._derived(state, source, "receipt", paid_on=payment["date"], payment_method_label=payment["method"], source_document_id=source["id"], tax_override=no_tax, tax_profile_id=None, discount=Discount().model_dump(mode="json"), notes="", terms="")
        document.update(tax_profile=no_tax, source_payment_id=payment["id"], source_quote_id=None)
        self._recalculated(document, [Line(description="Payment for " + source["number"], rate=payment["amount"])])
        document.update(state="issued", paid=document["totals"]["total"], balance=money(0, source["currency"]["precision"]))
        self._number(state, document)
        return document

    def _packing_slip(self, state, source, body):
        """A draft packing slip from an issued invoice or purchase order: its lines as ordered quantities, no prices."""
        if source["state"] != "issued":
            fail("INVALID_TRANSITION", "Issue the document before making a packing slip from it.", 409)
        address = source["business"]["address"] if source["kind"] == "purchase_order" else source["client"]["address"]
        document = self._derived(state, source, "packing_slip", ship_to=address[:MAX_SHIP_TO], source_document_id=source["id"], discount=Discount().model_dump(mode="json"), notes="", terms="")
        document["source_quote_id"] = None
        lines = [Line.model_validate({**line, **LINE_KIND_FIELD_DEFAULTS, "rate": "0", "ordered_quantity": line["quantity"]}) for line in source["draft"]["lines"]]
        self._recalculated(document, lines)
        return document

    def _allocate(self, state, source, body):
        """Quote → full, deposit or balance invoice (contract 1.2.1 behaviour, unchanged)."""
        if source["state"] != "accepted":
            fail("QUOTE_NOT_ACCEPTED", "Accept the quote before converting it.", 409)
        allocated = [entry for entry in state["documents"].values() if entry.get("source_quote_id") == source["id"] and entry["state"] != "void"]
        remaining = Decimal(source["totals"]["total"]) - sum((Decimal(entry["totals"]["total"]) for entry in allocated), Decimal(0))
        value = Decimal(body.amount) if body.kind == "deposit" and body.amount is not None else remaining
        if value <= 0 or value > remaining or (body.kind == "full" and allocated):
            fail("ALLOCATION_CONFLICT", "The requested invoice exceeds the unallocated quote balance.", 409)
        precision = source["currency"]["precision"]
        if value != amount(value, precision):
            fail("CURRENCY_PRECISION", "The allocation exceeds the currency precision.")
        document = self._derived(state, source, "invoice", due_date=self._due(source), discount=Discount().model_dump(mode="json"))
        document.update({"allocation_kind": body.kind, "balance": money(value, precision)})
        fraction = value / Decimal(source["totals"]["total"])
        net = amount(Decimal(source["totals"]["net"]) * fraction, precision)
        taxes = [{**tax, "amount": money(Decimal(tax["amount"]) * fraction, precision)} for tax in source["totals"]["taxes"]]
        if taxes:
            taxes[-1]["amount"] = money(value - net - sum((Decimal(tax["amount"]) for tax in taxes[:-1]), Decimal(0)), precision)
        else:
            net = value
        document["draft"]["lines"] = [Line(description=f"{body.kind.title()} invoice for {source['number']}", rate=money(value if source["tax_profile"]["inclusive"] else net, precision)).model_dump(mode="json")]
        document["totals"] = {"subtotal": document["draft"]["lines"][0]["rate"], "discount": money(0, precision), "net": money(net, precision), "taxes": taxes, "total": money(value, precision), "lines": [{"net": money(net, precision), "discount": money(0, precision), "taxes": [tax["amount"] for tax in taxes], "total": money(value, precision)}]}
        return document

    def recurring(self, library_id, body):
        def mutate(state):
            created, existing, remaining, approval = [], 0, 0, []
            keys = {document["recurrence_key"] for document in state["documents"].values()}
            for stored in state["schedules"].values():
                schedule = Schedule.model_validate({key: value for key, value in stored.items() if key not in {"id", "created_at", "updated_at", "library_revision"}})
                if schedule.paused:
                    continue
                for index in range(schedule.end_count or 10000):
                    occurrence = next_occurrence(schedule.anchor_date, schedule.frequency, index)
                    if occurrence > self.today() or (schedule.end_date and occurrence > schedule.end_date):
                        break
                    key = f"{stored['id']}:{occurrence.isoformat()}"
                    if key in keys:
                        existing += 1
                        continue
                    if schedule.catch_up == "ask" and stored["id"] not in body.approved_schedule_ids:
                        approval.append(stored["id"])
                        break
                    if len(created) == 100:
                        remaining += 1
                        continue
                    draft = schedule.draft.model_copy(deep=True)
                    terms = (draft.due_date - draft.issue_date).days if draft.due_date else 14
                    draft.issue_date, draft.due_date, draft.valid_until = occurrence, occurrence + timedelta(days=terms), None
                    document = self._document(state, draft)
                    document["recurrence_key"] = key
                    state["documents"][document["id"]] = document
                    keys.add(key)
                    created.append(document["id"])
            return {"created_document_ids": created, "existing_count": existing, "remaining_count": remaining, "approval_required": approval}
        return self.libraries.get(library_id).transaction(body.expected_revision, mutate, event={"action": "recurring_drafts_created"})

    def preview(self, library_id, body):
        state = self.libraries.get(library_id).read()
        if state["revision"] != body.expected_revision:
            fail("REVISION_CONFLICT", "The invoice library changed. Reload before continuing.", 409)
        return self.record(library_id, "documents", body.document_id) if body.document_id else self._document(state, body.draft)

    def report(self, library_id, business_id, currency_id, start, end, client_id=None):
        if start > end or (end - start).days > 3660:
            fail("INVALID_DATE_RANGE", "Choose an ordered report period of at most ten years.")
        state = self.libraries.get(library_id).read()
        business = get_record(state, "businesses", business_id)
        currency = configuration(business, "currencies", currency_id, "default_currency_id")
        precision = currency["precision"]
        totals = {key: Decimal(0) for key in ("invoiced", "received", "outstanding", "overdue")}
        clients = {}

        def in_period(day):
            return start.isoformat() <= day <= end.isoformat()
        for stored in state["documents"].values():
            document = self.status(stored)
            # Invoices count; credit notes reduce invoiced; a receipt counts only when it is stand-alone (one made
            # from a payment is already counted through that payment).
            revenue = KIND_RULES[document["kind"]].in_revenue
            if revenue == "standalone" and document["source_payment_id"]:
                revenue = "no"
            if document["business_id"] != business_id or revenue == "no" or document["state"] != "issued" or document["currency"] != currency or (client_id and document["draft"]["client_id"] != client_id):
                continue
            client = clients.setdefault(document["draft"]["client_id"], {"client_id": document["draft"]["client_id"], "name": document["client"]["name"], **{key: Decimal(0) for key in totals}})
            total = Decimal(document["totals"]["total"])
            if in_period(document["draft"]["issue_date"]):
                client["invoiced"] += -total if revenue == "reduces" else total
            if revenue == "standalone":
                if in_period(document["draft"]["paid_on"]):
                    client["received"] += total
                continue
            if revenue == "reduces":
                continue
            if document["draft"]["issue_date"] <= end.isoformat():
                client["outstanding"] += Decimal(document["balance"])
                if document["status"] == "Overdue":
                    client["overdue"] += Decimal(document["balance"])
            for payment in state["payments"].values():
                if payment["document_id"] == document["id"] and in_period(payment["date"]):
                    client["received"] += Decimal(payment["amount"])
        for client in clients.values():
            for key in totals:
                totals[key] += client[key]
                client[key] = money(client[key], precision)
        return {"business_id": business_id, "currency": currency, "start": start.isoformat(), "end": end.isoformat(), **{key: money(value, precision) for key, value in totals.items()}, "clients": list(clients.values())}


def report_csv(report):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["Client", "Currency", "Invoiced", "Received", "Outstanding", "Overdue"])
    for client in report["clients"]:
        label = client["name"]
        safe_label = "'" + label if label.lstrip().startswith(("=", "+", "-", "@")) else label
        writer.writerow([safe_label, report["currency"]["code"], client["invoiced"], client["received"], client["outstanding"], client["overdue"]])
    result = output.getvalue().encode("utf-8-sig")
    if len(result) > MAX_CSV_BYTES:
        fail("REPORT_TOO_LARGE", "The CSV report exceeds the supported size.", 413)
    return result
