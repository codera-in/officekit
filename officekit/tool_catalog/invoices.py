"""Local folder-based invoicing; development-only until installed acceptance."""

# Tools batch 1 (TB-11): the document types and the amount-in-words setting are search-only
# entries ("search_only": True). Each opens Invoices with a preset
# (slice destinations in assets/officekit-slice-invoices.js).
_INVOICES = {"category": "Finance & Documents", "tab": "invoices", "icon": "fa-file-invoice-dollar"}

TOOLS = [
    {"id": "invoice_manager", "name": "Invoices", "category": "Finance & Documents", "tab": "invoices", "desc": "Create branded invoices, quotes, receipts, credit notes, purchase orders, packing slips and expense reports with business profiles, currencies, saved contacts and items, payments and folder-based data", "icon": "fa-file-invoice-dollar"},
    {"id": "invoice_proforma", "search_only": True, "name": "Proforma invoice", **_INVOICES, "desc": "Start a proforma invoice in Invoices, numbered PRO- and convertible to an invoice"},
    {"id": "invoice_receipt", "search_only": True, "name": "Receipt", **_INVOICES, "desc": "Start a cash-sale receipt in Invoices, or make one from a recorded payment"},
    {"id": "invoice_credit_note", "search_only": True, "name": "Credit note", **_INVOICES, "desc": "Credit part or all of an issued invoice, capped at its balance, with a printed reason"},
    {"id": "invoice_purchase_order", "search_only": True, "name": "Purchase order", **_INVOICES, "desc": "Start a purchase order to a supplier in Invoices, numbered PO-"},
    {"id": "invoice_packing_slip", "search_only": True, "name": "Packing slip", **_INVOICES, "desc": "Start a packing slip with ordered and shipped quantities and no prices"},
    {"id": "invoice_expense_report", "search_only": True, "name": "Expense report", **_INVOICES, "desc": "Start an expense report for a period with dated, categorised lines and subtotals"},
    {"id": "invoice_amount_in_words", "search_only": True, "name": "Amount in words", **_INVOICES, "desc": "Print the invoice total in words, in million and billion or lakh and crore"},
]

KEYWORDS = {
    "invoice_manager": ["invoice", "invoicing", "quote", "estimate", "billing", "business profile", "payment", "client", "item catalogue", "recurring invoice"],
    "invoice_proforma": ["proforma", "pro forma", "proforma invoice", "advance invoice"],
    "invoice_receipt": ["receipt", "cash sale", "payment receipt", "sales receipt"],
    "invoice_credit_note": ["credit note", "credit memo", "refund", "invoice correction"],
    "invoice_purchase_order": ["purchase order", "po", "supplier order", "vendor order"],
    "invoice_packing_slip": ["packing slip", "packing list", "delivery note", "shipping slip"],
    "invoice_expense_report": ["expense report", "expenses", "expense claim", "reimbursement"],
    "invoice_amount_in_words": ["amount in words", "number to words", "rupees in words", "cheque words", "lakh crore"],
}
