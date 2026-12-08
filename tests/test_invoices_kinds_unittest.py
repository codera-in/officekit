"""Business document kinds (contract INV 1.3.0, TB-5): rule table, numbering, roles, credits, receipts, reports."""

import io
from datetime import date
from decimal import Decimal

import pytest
from pydantic import ValidationError
from pypdf import PdfReader

from officekit.invoices import models as m
from officekit.invoices.domain import KIND_FIELD_DEFAULTS, KIND_RULES, InvoiceError, prefix_field
from officekit.invoices.pdf import render_pdf
from test_invoices_domain import save_draft, transition, world  # noqa: F401  (pytest fixture)

DEFAULT_PREFIXES = {"invoice": "INV-", "quote": "QUO-", "estimate": "EST-", "proforma": "PRO-", "receipt": "REC-", "credit_note": "CN-", "purchase_order": "PO-", "packing_slip": "PS-", "expense_report": "EXP-"}


def code_of(call):
    with pytest.raises(InvoiceError) as error:
        call()
    return error.value.code, error.value.status


def revision(world):
    return world[1].state["revision"]


def contact(world, name, roles):
    service, repo, business, _ = world
    return service.save("library", "clients", m.ClientWrite(business_id=business["id"], name=name, roles=roles, expected_revision=revision(world)))


def kind_draft(world, kind, **fields):
    service, repo, business, client = world
    fields = {"client_id": client["id"], "issue_date": "2026-10-25", "lines": [{"description": "Consulting", "quantity": "2", "rate": "50"}], **fields}
    return service.save("library", "documents", m.DraftWrite(expected_revision=revision(world), business_id=business["id"], kind=kind, **fields))


def pay(world, document, value):
    service = world[0]
    return service.payment("library", document["id"], m.Payment(expected_revision=revision(world), amount=value, date="2026-10-25", method="Bank", idempotency_key=m.new_id()))


def convert(world, source, kind, **fields):
    service = world[0]
    return service.convert("library", m.DocumentConversion(expected_revision=revision(world), source_document_id=source["id"], kind=kind, idempotency_key=fields.pop("key", m.new_id()), **fields))["documents"][0]


def pdf_text(document, repo):
    return "\n".join(page.extract_text() for page in PdfReader(io.BytesIO(render_pdf(document, repo))).pages)


def test_every_kind_has_a_rule_and_a_default_prefix_so_numbering_never_raises():
    assert set(KIND_RULES) == set(m.DOCUMENT_KINDS)
    numbering = m.Numbering()
    for kind in m.DOCUMENT_KINDS:
        assert getattr(numbering, prefix_field(kind)) == DEFAULT_PREFIXES[kind]
        assert KIND_RULES[kind].fields <= set(KIND_FIELD_DEFAULTS) | {"line.category", "line.ordered_quantity"}
    assert [kind for kind, rule in KIND_RULES.items() if rule.payable] == ["invoice"]
    assert [kind for kind, rule in KIND_RULES.items() if rule.issued_paid] == ["receipt"]
    assert not KIND_RULES["packing_slip"].shows_prices
    assert KIND_RULES["purchase_order"].party_role == "supplier"


def test_each_kind_issues_with_its_own_prefix(world):
    supplier = contact(world, "Supplier", ["client", "supplier"])
    extra = {"proforma": {"valid_until": "2026-11-30"}, "receipt": {"paid_on": "2026-10-25"}, "purchase_order": {"deliver_by": "2026-11-30", "client_id": supplier["id"]}, "packing_slip": {"ship_to": "Dock 4"}, "expense_report": {"period_start": "2026-10-01", "period_end": "2026-10-31"}}
    for kind in ("proforma", "receipt", "purchase_order", "packing_slip", "expense_report"):
        issued = transition(world, kind_draft(world, kind, **extra[kind]))
        assert issued["number"] == DEFAULT_PREFIXES[kind] + "001", kind
        assert issued["archive_status"] == "ready"


def test_fields_sent_for_the_wrong_kind_are_refused(world):
    for kind, fields in (("invoice", {"reason": "Damaged"}), ("quote", {"ship_to": "Dock"}), ("receipt", {"reimbursed": True}),
                         ("expense_report", {"lines": [{"description": "Box", "quantity": "1", "ordered_quantity": "2"}]}),
                         ("packing_slip", {"lines": [{"description": "Taxi", "category": "Travel"}]}),
                         ("proforma", {"due_date": "2026-11-30"})):
        assert code_of(lambda: kind_draft(world, kind, **fields)) == ("field_not_allowed_for_kind", 422), kind
    report = kind_draft(world, "expense_report", period_start="2026-10-01", period_end="2026-10-31", reimbursed=True, lines=[{"description": "Taxi", "category": "Travel", "rate": "12"}])
    assert report["draft"]["lines"][0]["category"] == "Travel" and report["totals"]["categories"] == [{"category": "Travel", "total": "12.00"}]
    slip = kind_draft(world, "packing_slip", ship_to="Dock 4", ship_date="2026-10-26", lines=[{"description": "Box", "quantity": "2", "ordered_quantity": "5"}])
    assert slip["draft"]["lines"][0]["ordered_quantity"] == "5"


def test_model_bounds_for_kind_fields():
    common = {"business_id": m.new_id(), "client_id": m.new_id(), "issue_date": "2026-10-25", "lines": [{"description": "x"}]}
    for fields in ({"period_start": "2026-10-01"}, {"period_start": "2026-10-02", "period_end": "2026-10-01"}, {"period_start": "2025-01-01", "period_end": "2026-10-01"}, {"reason": "x" * (m.MAX_CREDIT_REASON + 1)}, {"ship_to": "x" * (m.MAX_SHIP_TO + 1)}):
        with pytest.raises(ValidationError):
            m.Draft(**common, **fields)
    with pytest.raises(ValidationError):
        m.Line(description="Box", quantity="3", ordered_quantity="2")
    with pytest.raises(ValidationError):
        m.Client(business_id=m.new_id(), name="Both", roles=["client", "client"])
    with pytest.raises(ValidationError):
        m.Client(business_id=m.new_id(), name="None", roles=[])
    assert m.Client(business_id=m.new_id(), name="Default").roles == ["client"]
    assert m.Template().amount_in_words.model_dump() == {"enabled": False, "wording": "currency"}
    with pytest.raises(ValidationError):
        m.DocumentConversion(expected_revision=0, source_document_id=m.new_id(), kind="receipt", idempotency_key=m.new_id())
    with pytest.raises(ValidationError):
        m.DocumentConversion(expected_revision=0, source_document_id=m.new_id(), kind="full", payment_id=m.new_id(), idempotency_key=m.new_id())
    legacy = m.Conversion(expected_revision=0, source_quote_id="0" * 8 + "-0000-0000-0000-" + "0" * 12, idempotency_key=m.new_id())
    assert legacy.source_document_id.startswith("0000")


def test_purchase_orders_need_a_supplier_and_selling_kinds_need_a_client(world):
    supplier_only = contact(world, "Parts Co", ["supplier"])
    assert code_of(lambda: kind_draft(world, "purchase_order")) == ("contact_role_mismatch", 422)
    assert code_of(lambda: kind_draft(world, "invoice", client_id=supplier_only["id"])) == ("contact_role_mismatch", 422)
    order = kind_draft(world, "purchase_order", client_id=supplier_only["id"], deliver_by="2026-11-01")
    assert order["kind"] == "purchase_order"
    assert kind_draft(world, "expense_report", client_id=supplier_only["id"])["kind"] == "expense_report"


def test_credit_note_is_capped_by_the_balance_applied_at_issue_and_released_on_void(world):
    service, repo, business, client = world
    assert code_of(lambda: kind_draft(world, "credit_note")) == ("source_required", 422)
    invoice = save_draft(world)
    draft_note = kind_draft(world, "credit_note", source_document_id=invoice["id"], reason="Damaged", lines=[{"description": "Credit", "rate": "30"}])
    assert code_of(lambda: transition(world, draft_note)) == ("source_not_issued_invoice", 409)
    invoice = transition(world, invoice)
    pay(world, invoice, "40")
    too_much = kind_draft(world, "credit_note", source_document_id=invoice["id"], lines=[{"description": "Credit", "rate": "61"}])
    assert code_of(lambda: transition(world, too_much)) == ("credit_exceeds_balance", 409)
    note = transition(world, draft_note)
    assert note["number"] == "CN-001" and note["source_number"] == "INV-001"
    credited = service.record("library", "documents", invoice["id"])
    assert (credited["credited"], credited["balance"], credited["status"]) == ("30.00", "30.00", "Partially paid")
    assert code_of(lambda: pay(world, invoice, "31")) == ("PAYMENT_STATE", 409)
    assert code_of(lambda: transition(world, credited, "void")) == ("PAYMENT_EXISTS", 409)
    assert code_of(lambda: pay(world, note, "1")) == ("not_payable", 409)
    assert code_of(lambda: transition(world, note, "accept")) == ("INVALID_TRANSITION", 409)
    assert "Credit for INV-001" in pdf_text(note, repo) and "Reason: Damaged" in pdf_text(note, repo)
    transition(world, note, "void")
    released = service.record("library", "documents", invoice["id"])
    assert (released["credited"], released["balance"]) == ("0.00", "60.00")


def test_a_fully_credited_invoice_reads_credited_and_cannot_be_voided_until_released(world):
    service = world[0]
    invoice = transition(world, save_draft(world))
    note = transition(world, kind_draft(world, "credit_note", source_document_id=invoice["id"], lines=[{"description": "All", "rate": "100"}]))
    full = service.record("library", "documents", invoice["id"])
    assert (full["status"], full["balance"]) == ("Credited", "0.00")
    assert code_of(lambda: transition(world, full, "void")) == ("CREDIT_EXISTS", 409)
    assert "Credited" in pdf_text(full, world[1])
    transition(world, note, "void")
    assert transition(world, full, "void")["status"] == "Void"


def test_credit_notes_check_the_source_business_kind_and_currency(world):
    service, repo, business, client = world
    other = service.save("library", "businesses", m.BusinessWrite(name="Other", expected_revision=revision(world)))
    other_client = service.save("library", "clients", m.ClientWrite(business_id=other["id"], name="Elsewhere", expected_revision=revision(world)))
    foreign = service.save("library", "documents", m.DraftWrite(expected_revision=revision(world), business_id=other["id"], client_id=other_client["id"], issue_date="2026-10-25", lines=[{"description": "x"}]))
    assert code_of(lambda: kind_draft(world, "credit_note", source_document_id=foreign["id"])) == ("PROFILE_MISMATCH", 422)
    assert code_of(lambda: kind_draft(world, "credit_note", source_document_id=m.new_id())) == ("NOT_FOUND", 404)
    quote = transition(world, kind_draft(world, "quote"))
    assert code_of(lambda: transition(world, kind_draft(world, "credit_note", source_document_id=quote["id"]))) == ("source_not_issued_invoice", 409)
    invoice = transition(world, save_draft(world))
    euro = {"code": "EUR", "symbol": "€"}
    assert code_of(lambda: transition(world, kind_draft(world, "credit_note", source_document_id=invoice["id"], currency_override=euro))) == ("source_not_issued_invoice", 409)


def test_receipts_from_payments_are_issued_once_and_stand_alone_receipts_are_paid(world):
    service, repo, business, client = world
    invoice = transition(world, save_draft(world))
    payment = pay(world, invoice, "40")["payments"][0]
    receipt = convert(world, invoice, "receipt", payment_id=payment["id"])
    assert (receipt["kind"], receipt["state"], receipt["number"], receipt["status"]) == ("receipt", "issued", "REC-001", "Paid")
    assert (receipt["totals"]["total"], receipt["paid"], receipt["balance"], receipt["archive_status"]) == ("40.00", "40.00", "0.00", "ready")
    assert receipt["draft"]["paid_on"] == "2026-10-25" and receipt["draft"]["payment_method_label"] == "Bank"
    assert convert(world, invoice, "receipt", payment_id=payment["id"])["id"] == receipt["id"]
    assert code_of(lambda: pay(world, receipt, "1")) == ("not_payable", 409)
    text = pdf_text(receipt, repo)
    assert "RECEIPT" in text and "Paid on: 2026-10-25" in text and "Payment method: Bank" in text and "IBAN" not in text
    assert code_of(lambda: convert(world, invoice, "receipt", payment_id=m.new_id())) == ("PAYMENT_UNAVAILABLE", 409)
    transition(world, receipt, "void")
    assert convert(world, invoice, "receipt", payment_id=payment["id"])["number"] == "REC-002"
    standalone = transition(world, kind_draft(world, "receipt", payment_method_label="Cash"))
    assert (standalone["status"], standalone["paid"], standalone["balance"], standalone["draft"]["paid_on"]) == ("Paid", "100.00", "0.00", "2026-10-25")


def test_receipt_issue_keeps_the_receipt_when_archiving_fails(world, monkeypatch):
    service, repo, business, client = world
    invoice = transition(world, save_draft(world))
    payment = pay(world, invoice, "10")["payments"][0]

    def denied(*args):
        raise OSError("full")
    monkeypatch.setattr(repo, "archive_document", denied)
    receipt = convert(world, invoice, "receipt", payment_id=payment["id"])
    assert receipt["state"] == "issued" and receipt["archive_status"] == "pending"


def test_reports_are_net_of_credit_notes_and_count_receipts_once(world):
    service, repo, business, client = world
    invoice = transition(world, save_draft(world))
    payment = pay(world, invoice, "40")["payments"][0]
    convert(world, invoice, "receipt", payment_id=payment["id"])
    transition(world, kind_draft(world, "credit_note", source_document_id=invoice["id"], lines=[{"description": "Credit", "rate": "30"}]))
    transition(world, kind_draft(world, "receipt", lines=[{"description": "Cash sale", "rate": "50"}]))
    transition(world, kind_draft(world, "quote"))
    report = service.report("library", business["id"], business["default_currency_id"], date(2026, 10, 1), date(2026, 10, 31))
    assert (report["invoiced"], report["received"], report["outstanding"]) == ("120.00", "90.00", "30.00")
    later = service.report("library", business["id"], business["default_currency_id"], date(2026, 11, 1), date(2026, 11, 30))
    assert (later["invoiced"], later["received"], later["outstanding"]) == ("0.00", "0.00", "30.00")


def test_conversions_follow_the_rule_table(world):
    service, repo, business, client = world
    quote = transition(world, kind_draft(world, "quote", valid_until="2026-11-30"))
    assert code_of(lambda: convert(world, quote, "proforma")) == ("QUOTE_NOT_ACCEPTED", 409)
    assert code_of(lambda: convert(world, quote, "packing_slip")) == ("conversion_not_allowed", 422)
    transition(world, quote, "accept")
    proforma = convert(world, quote, "proforma")
    assert (proforma["kind"], proforma["state"], proforma["totals"]["total"], proforma["draft"]["valid_until"]) == ("proforma", "draft", "100.00", "2026-11-24")
    assert code_of(lambda: convert(world, quote, "full")) == ("ALLOCATION_CONFLICT", 409)
    assert code_of(lambda: convert(world, quote, "proforma")) == ("ALLOCATION_CONFLICT", 409)
    assert code_of(lambda: convert(world, proforma, "invoice")) == ("INVALID_TRANSITION", 409)
    proforma = transition(world, proforma)
    assert proforma["number"] == "PRO-001" and proforma["status"] == "Issued"
    assert code_of(lambda: transition(world, proforma, "accept")) == ("INVALID_TRANSITION", 409)
    invoice = convert(world, proforma, "invoice")
    assert (invoice["kind"], invoice["draft"]["due_date"], invoice["draft"]["valid_until"], invoice["draft"]["lines"][0]["description"]) == ("invoice", "2026-11-08", None, "Consulting")
    service.today = lambda: date(2026, 12, 25)
    assert service.record("library", "documents", proforma["id"])["status"] == "Expired"


def test_packing_slips_copy_lines_without_prices_from_orders_and_invoices(world):
    service, repo, business, client = world
    supplier = contact(world, "Parts Co", ["supplier"])
    order = kind_draft(world, "purchase_order", client_id=supplier["id"], deliver_by="2026-11-01", lines=[{"description": "Bolts", "quantity": "5", "rate": "2"}])
    assert code_of(lambda: convert(world, order, "packing_slip")) == ("INVALID_TRANSITION", 409)
    order = transition(world, order)
    assert code_of(lambda: transition(world, order, "accept")) == ("INVALID_TRANSITION", 409)
    slip = convert(world, order, "packing_slip")
    assert (slip["kind"], slip["state"], slip["draft"]["deliver_by"], slip["draft"]["source_document_id"]) == ("packing_slip", "draft", None, order["id"])
    assert [(line["quantity"], line["ordered_quantity"], line["rate"]) for line in slip["draft"]["lines"]] == [("5", "5", "0")]
    assert slip["totals"]["total"] == "0.00"
    resaved = service.save("library", "documents", m.DraftWrite(expected_revision=revision(world), **{**slip["draft"], "lines": [{**slip["draft"]["lines"][0], "quantity": "2"}]}), slip["id"])
    text = pdf_text(resaved, repo)
    assert "PACKING SLIP" in text and "Ordered" in text and "In this box" in text and "Total" not in text and "Subtotal" not in text
    invoice = transition(world, save_draft(world))
    assert convert(world, invoice, "packing_slip")["draft"]["ship_to"] == ""
    quote = transition(world, kind_draft(world, "quote"))
    assert code_of(lambda: kind_draft(world, "packing_slip", source_document_id=quote["id"])) == ("conversion_not_allowed", 422)


def test_legacy_conversion_payloads_repeat_idempotently(world):
    service, repo, business, client = world
    quote = transition(world, kind_draft(world, "quote"))
    transition(world, quote, "accept")
    key = m.new_id()
    first = service.convert("library", m.Conversion(expected_revision=revision(world), source_quote_id=quote["id"], kind="deposit", amount="30", idempotency_key=key))["documents"][0]
    stored = repo.state["conversions"][key]["payload"]
    stored["source_quote_id"] = stored.pop("source_document_id")
    del stored["payment_id"]
    again = service.convert("library", m.Conversion(expected_revision=revision(world), source_quote_id=quote["id"], kind="deposit", amount="30", idempotency_key=key))
    assert again["documents"][0]["id"] == first["id"]


def test_kind_pdfs_print_their_titles_sections_and_amount_in_words(world):
    service, repo, business, client = world
    supplier = contact(world, "Parts Co", ["supplier"])
    order = kind_draft(world, "purchase_order", client_id=supplier["id"], deliver_by="2026-11-01")
    text = pdf_text(order, repo)
    assert "PURCHASE ORDER" in text and "Supplier" in text and "Deliver by: 2026-11-01" in text
    expenses = kind_draft(world, "expense_report", period_start="2026-10-01", period_end="2026-10-31", lines=[{"description": "Taxi", "category": "Travel", "rate": "12"}, {"description": "Train", "category": "Travel", "rate": "8"}, {"description": "Pens", "rate": "5"}])
    text = pdf_text(expenses, repo)
    assert "EXPENSE REPORT" in text and "Period: 2026-10-01 – 2026-10-31" in text and "Category subtotals" in text
    assert "Travel" in text and "$20.00" in text and "Uncategorised" in text
    invoice = save_draft(world, lines=[{"description": "Work", "rate": "123456.50"}])
    assert "Only" not in pdf_text(invoice, repo)
    invoice["template"]["amount_in_words"] = {"enabled": True, "wording": "indian"}
    assert "One Lakh Twenty Three Thousand Four Hundred Fifty Six Dollars and Fifty Cents Only" in pdf_text(invoice, repo).replace("\n", " ")
    slip = kind_draft(world, "packing_slip", ship_to="Dock 4")
    slip["template"]["amount_in_words"] = {"enabled": True, "wording": "western"}
    assert "Only" not in pdf_text(slip, repo) and "Ship to" in pdf_text(slip, repo)


def test_documents_list_filters_new_kinds(world):
    service, repo, business, client = world
    kind_draft(world, "expense_report")
    save_draft(world)
    page = service.page("library", "documents", business["id"], kind="expense_report")
    assert [item["kind"] for item in page["items"]] == ["expense_report"]
    assert Decimal(page["items"][0]["credited"]) == 0
