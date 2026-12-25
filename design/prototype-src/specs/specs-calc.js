// OfficeKit prototype specs: Calculators batch (25 tools).
// Read from index.html (#tab-calculators forms ~2767-3090, #tab-color 1831), index.html calculator JS (~13300-14100),
// assets/officekit-slice-calculators.js, assets/officekit-color.js, app.py, officekit/routes/calculators.py and
// officekit/engines/engine_calculators.py, engine_calculators_extra.py, engine_math.py, engine_units.py.
//
// Conventions used here:
// - Every calculator in the real app is LIVE: OfficeKitCalculatorShown() hides each form's Calculate button and
//   re-runs 300 ms after the last edit (officekit-slice-calculators.js:603-641, 840-854). So live: true, action: null.
//   (The hidden button labels are kept in `hiddenAction` for reference only.)
// - compute(values) returns the result object. On input the real tool rejects, compute THROWS an Error whose message
//   is the real text the app shows. An empty required field throws the real live hint "Fill in every field to see the result."
// - Select/seg values arrive as the option label shown in `options`.
// - Result actions: "answer-only" calculators (OFFICEKIT_ANSWER_ONLY_CALCULATORS, index.html:14218) show Copy only;
//   the others show Copy result + Save result + Download… (index.html:14235-14256).

SPEC({
  id: "loan_emi",
  src: "index.html:2767 (calc-form-emi), index.html:13828 runEmiCalc, index.html:13323 schedule, app.py:1068 LoanRequest, engine_calculators.py:81",
  lede: "Monthly payment for a fixed-rate loan, with total interest and the full month-by-month schedule.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "principal", label: "Loan amount", type: "money", unit: "$", default: 50000 },
    { id: "rate", label: "Interest rate", type: "number", unit: "%", default: 7.5, step: 0.1 },
    { id: "years", label: "Tenure", type: "number", unit: "years", default: 5 }
  ],
  action: null, hiddenAction: "Calculate EMI",
  live: true,
  compute(v) {
    const req = x => { if (x === '' || x == null || !Number.isFinite(Number(x))) throw new Error('Fill in every field to see the result.'); return Number(x); };
    const P = req(v.principal), R = req(v.rate), Y = req(v.years);
    if (P < 0 || P > 1e12) throw new Error('principal must be between 0 and 1,000,000,000,000');
    if (R < 0 || R > 1000) throw new Error('annual_interest_rate must be between 0% and 1,000%');
    if (Y < 1 / 12 || Y > 100) throw new Error('tenure_years must be between one month and 100 years');
    const n = Math.round(Y * 12);
    if (Math.abs(Y * 12 - n) > 1e-9) throw new Error('Loan tenure must resolve to a whole number of months');
    const half = x => Math.sign(x) * Math.round(Math.abs(x) + 1e-9); // half-up to whole cents
    const usd = c => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(c / 100);
    const p = half(P * 100), r = R / 1200;
    const pay = r === 0 ? half(p / n) : half(p * r * Math.pow(1 + r, n) / (Math.pow(1 + r, n) - 1));
    let bal = p, ti = 0, tp = 0; const rows = [];
    for (let m = 1; m <= n; m++) {
      let interest = 0, princ = 0, payment = 0;
      if (bal !== 0) {
        interest = half(bal * r);
        princ = m === n ? bal : Math.min(pay - interest, bal);
        if (m !== n && pay - interest <= 0) throw new Error('Payment does not reduce the loan balance');
        payment = princ + interest;
      }
      bal -= princ; ti += interest; tp += payment;
      rows.push([String(m), usd(payment), usd(princ), usd(interest), usd(bal)]);
    }
    return {
      kind: "kv",
      items: [["Monthly EMI", usd(pay)], ["Total interest", usd(ti)], ["Total payment", usd(tp)]],
      table: { caption: `Monthly repayment schedule · ${n} payments`, columns: ["Month", "Payment", "Principal", "Interest", "Remaining balance"], rows },
      note: `Nominal annual rate, monthly payments. Fees and extra payments are excluded, and the final payment adjusts for cent rounding. Saving keeps all ${n} months.`,
      copy: true, download: true
    };
  },
  result: {
    kind: "kv",
    items: [["Monthly EMI", "$1,001.90"], ["Total interest", "$10,113.82"], ["Total payment", "$60,113.82"]],
    note: "Nominal annual rate, monthly payments. Fees and extra payments are excluded, and the final payment adjusts for cent rounding.",
    copy: true, download: true
  },
  errors: ["Loan tenure must resolve to a whole number of months", "principal must be between 0 and 1,000,000,000,000", "annual_interest_rate must be between 0% and 1,000%", "tenure_years must be between one month and 100 years", "This calculation could not be completed.", "Your inputs are kept. Check that OfficeKit is running and try again.", "OfficeKit returned an invalid calculator result.", "Could not save this result. Your calculation is unchanged.", "Fill in every field to see the result."],
  custom: null
});

SPEC({
  id: "compound_interest",
  src: "index.html:2788 (calc-form-compound), index.html:13859 runCompoundCalc, app.py:1110 CompoundRequest, engine_calculators.py:174",
  lede: "Future balance of a starting sum plus monthly deposits, with a year-by-year growth history.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "principal", label: "Initial principal", type: "money", unit: "$", default: 10000, min: 0, max: 1e12 },
    { id: "rate", label: "Nominal annual rate", type: "number", unit: "%", default: 10, min: -100, max: 1000, help: "Greater than −100%; up to 1,000%." },
    { id: "years", label: "Time period", type: "number", unit: "years", default: 10, min: 0, max: 100, help: "From 0 to 100 years; fractional periods are supported." },
    { id: "monthly", label: "Monthly deposit", type: "money", unit: "$", default: 200, min: 0, max: 1e12 },
    { id: "freq", label: "Compounding frequency", type: "select", options: ["Annually", "Semiannually", "Quarterly", "Monthly", "Daily"], default: "Monthly" }
  ],
  action: null, hiddenAction: "Calculate Wealth Growth",
  live: true,
  compute(v) {
    const req = x => { if (x === '' || x == null || !Number.isFinite(Number(x))) throw new Error('Fill in every field to see the result.'); return Number(x); };
    const P = req(v.principal), R = req(v.rate), Y = req(v.years), M = req(v.monthly);
    if (R <= -100) throw new Error('Rate must be greater than −100%.');
    if (P < 0 || P > 1e12 || R > 1000 || Y < 0 || Y > 100 || M < 0 || M > 1e12) throw new Error('Request contains invalid or unsupported values.');
    const k = { Annually: 1, Semiannually: 2, Quarterly: 4, Monthly: 12, Daily: 365 }[v.freq || 'Monthly'];
    const f = Math.exp(Math.log1p(R / 100 / k) * k / 12);
    let months = Y * 12; if (Math.abs(months - Math.round(months)) <= 1e-10) months = Math.round(months);
    const full = Math.floor(months), part = months - full;
    let bal = P, inv = P; const hist = [];
    const r2 = x => Math.round(x * 100) / 100;
    const usd = x => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(x);
    for (let m = 1; m <= full; m++) {
      bal = bal * f + M; inv += M;
      if (m % 12 === 0) hist.push([`Year ${m / 12}`, inv, bal]);
    }
    if (part) bal *= Math.pow(f, part);
    if (Y > 0 && (!hist.length || hist[hist.length - 1][0] !== `Year ${Y}`)) hist.push([`Final · ${+Y.toFixed(4)} years`, inv, bal]);
    const fv = r2(bal), ti = r2(bal - inv);
    return {
      kind: "kv",
      items: [["Future balance", usd(fv)], ["Total invested", usd(r2(inv))], ["Total interest", usd(ti)]],
      formula: `${usd(r2(inv))} invested + ${usd(ti)} interest`,
      table: { caption: `Growth history (${hist.length} periods)`, columns: ["Period", "Invested", "Interest", "Balance"],
        rows: hist.slice(-8).map(([p, i, b]) => [p, usd(r2(i)), usd(r2(b - i)), usd(r2(b))]) },
      note: `${v.freq || 'Monthly'} (${k === 1 ? 'once a year' : k + ' times per year'}) · nominal annual rate · equivalent monthly accrual · ${M > 0 ? 'deposits at month-end' : 'no monthly deposits'} · ${part > 1e-8 ? `final ${+part.toFixed(4)} month earns interest only` : 'no partial final month'}`,
      copy: true, download: false
    };
  },
  result: { kind: "kv", items: [["Future balance", "$68,039.41"], ["Total invested", "$34,000.00"], ["Total interest", "$34,039.41"]], copy: true, download: false },
  errors: ["Rate must be greater than −100%.", "Request contains invalid or unsupported values.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "vat_salestax",
  src: "index.html:2825 (calc-form-vat), index.html:13943 runVatCalc, app.py:1246 VatRequest, engine_calculators.py:262",
  lede: "Enter the tax rate that applies to your case. OfficeKit does not look up local rates or determine jurisdiction-specific tax rules.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "amount", label: "Amount (currency units)", type: "number", default: 1000, min: 0, max: 1e12 },
    { id: "rate", label: "Tax rate · supplied by you", type: "number", unit: "%", default: 20, min: 0, max: 1000 },
    { id: "inclusive", label: "Amount is already tax-inclusive (Calculate reverse tax)", type: "toggle", default: false }
  ],
  action: null, hiddenAction: "Calculate Tax",
  live: true,
  compute(v) {
    const A = v.amount === '' || v.amount == null ? NaN : Number(v.amount), T = v.rate === '' || v.rate == null ? NaN : Number(v.rate);
    if (!Number.isFinite(A) || A < 0 || A > 1e12) throw new Error('Enter an amount from 0 to 1,000,000,000,000.');
    if (!Number.isFinite(T) || T < 0 || T > 1000) throw new Error('Enter a rate from 0% to 1,000%.');
    const c = x => Math.round(x * 100 + 1e-7); // half-up cents
    const fmt = cents => (cents / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    let net, tax, gross;
    if (v.inclusive) { gross = c(A); net = Math.round(gross / (1 + T / 100) + 1e-7); tax = gross - net; }
    else { net = c(A); tax = Math.round(net * T / 100 + 1e-7); gross = net + tax; }
    return {
      kind: "kv",
      items: [[`Tax (${T}%)`, fmt(tax)], ["Net amount", fmt(net)], ["Gross amount", fmt(gross)]],
      formula: `${fmt(net)} × ${T}%`,
      note: "Rate supplied by you · Jurisdiction not specified · Amounts rounded half-up to 2 decimal places. This is an arithmetic estimate, not jurisdiction-specific tax guidance.",
      copy: true, download: false
    };
  },
  result: { kind: "kv", items: [["Tax (20%)", "200.00"], ["Net amount", "1,000.00"], ["Gross amount", "1,200.00"]], note: "Enter the tax rate that applies to your case. OfficeKit does not look up local rates or determine jurisdiction-specific tax rules.", copy: true, download: false },
  errors: ["Enter an amount from 0 to 1,000,000,000,000.", "Enter a rate from 0% to 1,000%.", "Correct the amount to calculate a result.", "Correct the tax rate to calculate a result.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "freelance_rate",
  src: "index.html:2849 (calc-form-freelance), index.html:14035 runFreelanceCalc, app.py:1277 FreelanceRequest, engine_calculators.py:311",
  lede: "The hourly and day rate you need to bill to take home a target income after tax and expenses.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "target", label: "Target take-home / year", type: "money", unit: "$", default: 80000 },
    { id: "hours", label: "Billable hours / week", type: "number", default: 25 },
    { id: "vacation", label: "Vacation / sick weeks", type: "number", default: 4 },
    { id: "tax", label: "Tax estimate", type: "number", unit: "%", default: 25 },
    { id: "expenses", label: "Business expenses / year", type: "money", unit: "$", default: 5000, min: 0, max: 1e12, step: 0.01 }
  ],
  action: null, hiddenAction: "Calculate Hourly Rate",
  live: true,
  compute(v) {
    const req = x => { if (x === '' || x == null || !Number.isFinite(Number(x))) throw new Error('Fill in every field to see the result.'); return Number(x); };
    const T = req(v.target), H = req(v.hours), W = req(v.vacation), X = req(v.tax), E = req(v.expenses);
    if (H < 1) throw new Error('Enter at least 1 billable hour per week.');
    if (T < 0 || T > 1e12 || H > 168 || W < 0 || W >= 52 || X < 0 || X >= 100 || E < 0 || E > 1e12) throw new Error('Request contains invalid or unsupported values.');
    const hours = (52 - W) * H, gross = T / (1 - X / 100) + E, hourly = gross / hours, day = hourly * (H / 5);
    const usd = x => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(Math.round(x * 100) / 100);
    return {
      kind: "kv",
      items: [["Recommended hourly rate", `${usd(hourly)} / hr`], ["Recommended day rate", `${usd(day)} / day`], ["Gross annual revenue needed", usd(gross)]],
      formula: `${usd(gross)} a year ÷ ${Math.round(hours * 10) / 10} billable hours`,
      note: `Estimate assumptions · Grosses up your take-home target using your tax estimate, then adds ${usd(E)} annual business expenses. Uses ${52 - W} working weeks of billable time. Day rate assumes 5 workdays/week.`,
      copy: true, download: false
    };
  },
  result: { kind: "kv", items: [["Recommended hourly rate", "$93.06 / hr"], ["Recommended day rate", "$465.28 / day"], ["Gross annual revenue needed", "$111,666.67"]], copy: true, download: false },
  errors: ["Enter at least 1 billable hour per week.", "Request contains invalid or unsupported values.", "Correct billable hours to calculate a new rate.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "margin_markup",
  src: "index.html:2899 (calc-form-margin), index.html:13613 runFinancialUtility, app.py:1312, engine_calculators.py:361",
  lede: "Enter cost and revenue in the same currency. Money rounds half-up to cents; percentages use entered values. Margin uses revenue as its denominator; markup uses cost.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "cost", label: "Cost", type: "number", default: 80, min: 0, max: 1e12 },
    { id: "revenue", label: "Revenue", type: "number", default: 100, min: 0, max: 1e12 }
  ],
  action: null, hiddenAction: "Calculate margin",
  live: true,
  compute(v) {
    const req = x => { if (x === '' || x == null || !Number.isFinite(Number(x))) throw new Error('Fill in every field to see the result.'); return Number(x); };
    const C = req(v.cost), R = req(v.revenue);
    if (C < 0 || C > 1e12 || R < 0 || R > 1e12) throw new Error('Request contains invalid or unsupported values.');
    const r2 = x => Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7) / 100;
    const n2 = x => x.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const pct = x => x === null ? 'Undefined (zero denominator)' : `${n2(x)}%`;
    const profit = R - C;
    return {
      kind: "kv",
      items: [["Profit", n2(r2(profit))], ["Gross margin (profit ÷ revenue)", pct(R > 0 ? r2(profit / R * 100) : null)], ["Markup (profit ÷ cost)", pct(C > 0 ? r2(profit / C * 100) : null)]],
      formula: `${R.toLocaleString()} − ${C.toLocaleString()} (revenue − cost)`,
      note: "Negative profit is allowed when revenue is below cost. A zero denominator produces “undefined”, not a fabricated percentage. Taxes, fees and currency conversion are excluded.",
      copy: true, download: false
    };
  },
  result: { kind: "kv", items: [["Profit", "20.00"], ["Gross margin (profit ÷ revenue)", "20.00%"], ["Markup (profit ÷ cost)", "25.00%"]], copy: true, download: false },
  errors: ["Request contains invalid or unsupported values.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "break_even",
  src: "index.html:2911 (calc-form-break-even), index.html:13565 officekitBreakEvenInputError, app.py:1153, engine_calculators.py:411",
  lede: "Required units are rounded up to the next whole unit so revenue covers fixed costs.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "fixed", label: "Fixed costs", type: "number", default: 1000, min: 0, max: 1e12 },
    { id: "price", label: "Price / unit", type: "number", default: 50, min: 0, max: 1e12 },
    { id: "cost", label: "Variable cost / unit", type: "number", default: 20, min: 0, max: 1e12 }
  ],
  action: null, hiddenAction: "Calculate break-even",
  live: true,
  compute(v) {
    const F = Number(v.fixed), P = Number(v.price), C = Number(v.cost);
    for (const [x, l] of [[v.fixed, 'fixed costs'], [v.price, 'price per unit'], [v.cost, 'variable cost per unit']]) {
      const n = x === '' || x == null ? NaN : Number(x);
      if (!Number.isFinite(n) || n < 0 || n > 1e12) throw new Error(`Enter ${l} from 0 to 1,000,000,000,000.`);
    }
    if (P <= C) throw new Error('Enter a price per unit greater than the variable cost per unit.');
    const cm = P - C, units = Math.ceil(F / cm - 1e-12), rev = units * P;
    const n2 = x => x.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return {
      kind: "kv",
      items: [["Whole units required", units.toLocaleString()], ["Contribution per unit", n2(cm)], ["Revenue required", n2(Math.round(rev * 100) / 100)]],
      formula: `${F.toLocaleString()} ÷ (${P.toLocaleString()} − ${C.toLocaleString()}), rounded up`,
      note: "Price must exceed variable cost. This simplified model excludes tax, fees, discounts, multiple products and other variable costs.",
      copy: true, download: false
    };
  },
  result: { kind: "kv", items: [["Whole units required", "34"], ["Contribution per unit", "30.00"], ["Revenue required", "1,700.00"]], copy: true, download: false },
  errors: ["Enter a price per unit greater than the variable cost per unit.", "Enter fixed costs from 0 to 1,000,000,000,000.", "Update fixed costs to continue.", "Update the price per unit to continue.", "Your fixed costs and variable cost are kept.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "simple_interest",
  src: "index.html:2924 (calc-form-simple-interest), index.html:13613 runFinancialUtility, app.py:1211, engine_calculators.py:500",
  lede: "Interest on a fixed sum with no compounding, for a duration in years or months.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "principal", label: "Principal", type: "number", default: 1000, min: 0, max: 1e12 },
    { id: "rate", label: "Annual rate", type: "number", unit: "%", default: 10, min: 0, max: 1000 },
    { id: "time", label: "Duration", type: "number", default: 2, min: 0.000001, max: 1200 },
    { id: "unit", label: "Duration unit", type: "select", options: ["Years", "Months"], default: "Years" }
  ],
  action: null, hiddenAction: "Calculate interest",
  live: true,
  compute(v) {
    const req = x => { if (x === '' || x == null || !Number.isFinite(Number(x))) throw new Error('Fill in every field to see the result.'); return Number(x); };
    const P = req(v.principal), R = req(v.rate), D = req(v.time), unit = (v.unit || 'Years').toLowerCase();
    if (P < 0 || P > 1e12) throw new Error('Enter a principal within the supported range (0 to 1,000,000,000,000).');
    if (R < 0 || R > 1000 || D <= 0 || D > 1200) throw new Error('Request contains invalid or unsupported values.');
    const maxD = unit === 'years' ? 100 : 1200;
    if (D > maxD) throw new Error(`time_value must be greater than 0 and no more than ${maxD} ${unit}`);
    const yrs = unit === 'years' ? D : D / 12, p = Math.round(P * 100 + 1e-7) / 100;
    const interest = Math.round(p * R / 100 * yrs * 100 + 1e-7) / 100;
    const n2 = x => x.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return {
      kind: "kv",
      items: [["Simple interest", n2(interest)], ["Total amount", n2(p + interest)]],
      formula: `${P.toLocaleString()} × ${R.toLocaleString()}% × ${D.toLocaleString()} ${unit}`,
      note: `Duration in years: ${yrs.toLocaleString(undefined, { maximumFractionDigits: 4 })}. Method: No compounding · half-up cent rounding. No fees, tax, day-count convention or irregular-period handling.`,
      copy: true, download: false
    };
  },
  result: { kind: "kv", items: [["Simple interest", "200.00"], ["Total amount", "1,200.00"]], copy: true, download: false },
  errors: ["Enter a principal within the supported range (0 to 1,000,000,000,000).", "time_value must be greater than 0 and no more than 100 years", "Update the principal to continue.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "depreciation",
  src: "index.html:2938 (calc-form-depreciation), index.html:13661 table, app.py:1174, engine_calculators.py:448",
  lede: "An annual straight-line schedule that ends exactly at the salvage value.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "cost", label: "Asset cost", type: "number", default: 10000, min: 0, max: 1e12 },
    { id: "salvage", label: "Salvage value", type: "number", default: 1000, min: 0, max: 1e12 },
    { id: "life", label: "Useful life (years)", type: "number", default: 3, min: 1, max: 100, step: 1 }
  ],
  action: null, hiddenAction: "Calculate schedule",
  live: true,
  compute(v) {
    const req = x => { if (x === '' || x == null || !Number.isFinite(Number(x))) throw new Error('Fill in every field to see the result.'); return Number(x); };
    const C = req(v.cost), S = req(v.salvage), L = req(v.life);
    if (S > C) throw new Error(`Salvage value must be less than or equal to asset cost (${C.toLocaleString()}).`);
    if (C < 0 || C > 1e12 || S < 0 || !Number.isInteger(L) || L < 1 || L > 100) throw new Error('Request contains invalid or unsupported values.');
    const c = x => Math.round(x * 100 + 1e-7); // integer cents, half-up
    const base = c(C) - c(S), annual = Math.round(base / L + 1e-7);
    const n2 = cents => (cents / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    let remaining = base, book = c(C); const rows = [];
    for (let y = 1; y <= L; y++) {
      const d = y === L ? remaining : Math.min(annual, remaining);
      remaining -= d; book -= d; rows.push([String(y), n2(d), n2(book)]);
    }
    return {
      kind: "kv",
      items: [["Annual depreciation", n2(annual)], ["Total depreciable", n2(base)], ["Final book value", n2(book)]],
      formula: `(${C.toLocaleString()} − ${S.toLocaleString()}) ÷ ${L} years`,
      table: { caption: "Annual schedule · amounts in the entered currency", columns: ["Year", "Depreciation", "Book value"], rows: rows.slice(0, 8) },
      note: "Straight-line only. The final period adjusts for cent rounding. Dates, partial years, declining-balance methods, tax treatment and currency conversion are excluded.",
      copy: true, download: false
    };
  },
  result: { kind: "kv", items: [["Annual depreciation", "3,000.00"], ["Total depreciable", "9,000.00"], ["Final book value", "1,000.00"]], copy: true, download: false },
  errors: ["Salvage value must be less than or equal to asset cost (10,000).", "Update the salvage value to continue.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "everyday_percentages",
  src: "index.html:2951 (calc-form-percentages), index.html:13613 runFinancialUtility, app.py:1352, engine_calculators.py:30-78",
  lede: "A percentage of a value, the percentage change between two values, or a discount and sale price.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "mode", label: "What would you like to calculate?", type: "select", options: ["Percent of a value", "Percentage change", "Discount and sale price"], default: "Percent of a value" },
    { id: "percent", label: "Percentage (%)", type: "number", default: 15, min: 0, max: 1000000, showIf: { field: "mode", is: "Percent of a value" } },
    { id: "value", label: "Value", type: "number", default: 240, min: 0, max: 1e12, showIf: { field: "mode", is: "Percent of a value" } },
    { id: "original", label: "Original value", type: "number", default: 80, min: 0, max: 1e12, showIf: { field: "mode", is: "Percentage change" } },
    { id: "newValue", label: "New value", type: "number", default: 100, min: 0, max: 1e12, showIf: { field: "mode", is: "Percentage change" } },
    { id: "price", label: "Price before discount", type: "number", default: 100, min: 0, max: 1e12, showIf: { field: "mode", is: "Discount and sale price" } },
    { id: "discount", label: "Discount (%)", type: "number", default: 20, min: 0, max: 100, showIf: { field: "mode", is: "Discount and sale price" } }
  ],
  action: null, hiddenAction: "Calculate",
  live: true,
  compute(v) {
    const req = x => { if (x === '' || x == null || !Number.isFinite(Number(x))) throw new Error('Fill in every field to see the result.'); return Number(x); };
    const r2 = x => Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7) / 100;
    const bad = () => { throw new Error('Request contains invalid or unsupported values.'); };
    const mode = v.mode || 'Percent of a value';
    if (mode === 'Percent of a value') {
      const p = req(v.percent), x = req(v.value);
      if (p < 0 || p > 1e6 || x < 0 || x > 1e12) bad();
      return { kind: "kv", items: [[`${p}% of ${x}`, r2(p * x / 100).toFixed(2)]], formula: `${x.toLocaleString()} × ${p.toLocaleString()}%`, note: "Results round half-up to two decimal places. Percentage change requires a non-zero original value. Taxes, currency and jurisdiction are not inferred.", copy: true, download: false };
    }
    if (mode === 'Percentage change') {
      const o = req(v.original), n = req(v.newValue);
      if (o === 0) throw new Error('Enter an original value greater than zero to calculate percentage change.');
      if (o < 0 || o > 1e12 || n < 0 || n > 1e12) bad();
      const pc = r2((n - o) * 100 / o);
      return { kind: "kv", items: [["Percentage change", `${pc > 0 ? '+' : ''}${pc.toFixed(2)}%`], ["Change", r2(n - o).toFixed(2)], ["Direction", n > o ? 'increase' : n < o ? 'decrease' : 'no change']],
        formula: `(${n.toLocaleString()} − ${o.toLocaleString()}) ÷ ${o.toLocaleString()}`, note: "Original value must be non-zero; currency and units are not inferred.", copy: true, download: false };
    }
    const price = req(v.price), d = req(v.discount);
    if (price < 0 || price > 1e12 || d < 0 || d > 100) bad();
    const save = r2(price * d / 100);
    return { kind: "kv", items: [["Price after discount", r2(price - save).toFixed(2)], ["Savings", save.toFixed(2)]],
      formula: `${price.toLocaleString()} − ${d.toLocaleString()}% of ${price.toLocaleString()}`, note: `Discount: ${d.toFixed(2)}%. Taxes and currency are not inferred.`, copy: true, download: false };
  },
  result: { kind: "kv", items: [["15% of 240", "36.00"]], copy: true, download: false },
  errors: ["Enter an original value greater than zero to calculate percentage change.", "Update the original value to continue.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "math_eval",
  src: "index.html:2878 (calc-form-scientific), index.html:13473 runScientificCalculator, app.py:2768 MathEvalRequest, engine_math.py",
  lede: "Evaluate an expression with approved functions and constants, in radians or degrees.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "expr", label: "Expression", type: "text", placeholder: "sqrt(2) * 20", default: "", maxLength: 512,
      help: "Supports bounded arithmetic, constants and approved functions. Calculations run on this device; unsupported expressions show an input error." },
    { id: "angle", label: "Angle mode", type: "select", options: ["Radians", "Degrees"], default: "Radians" }
  ],
  action: null, hiddenAction: "Calculate",
  live: true,
  compute(v) {
    const src = String(v.expr ?? '');
    if (!src.trim()) throw new Error('Enter an expression to calculate.');
    const deg = v.angle === 'Degrees', BAD = 'Check the expression syntax, for example: sqrt(256) * 4 + 1.';
    const ok = x => { if (typeof x !== 'number' || !Number.isFinite(x) || Math.abs(x) > 1e100) throw new Error(BAD); return x; };
    const toR = x => deg ? x * Math.PI / 180 : x, fromR = x => deg ? x * 180 / Math.PI : x;
    const fact = n => { if (!Number.isInteger(n) || n < 0 || n > 69) throw new Error(BAD); let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
    const F = { abs: [Math.abs, 1, 1], acos: [x => fromR(Math.acos(x)), 1, 1], asin: [x => fromR(Math.asin(x)), 1, 1], atan: [x => fromR(Math.atan(x)), 1, 1],
      atan2: [(y, x) => fromR(Math.atan2(y, x)), 2, 2], ceil: [Math.ceil, 1, 1], cos: [x => Math.cos(toR(x)), 1, 1], cosh: [Math.cosh, 1, 1],
      degrees: [x => x * 180 / Math.PI, 1, 1], factorial: [fact, 1, 1], floor: [Math.floor, 1, 1], hypot: [Math.hypot, 2, 2], ln: [Math.log, 1, 1],
      log: [(x, b) => b === undefined ? Math.log(x) : Math.log(x) / Math.log(b), 1, 2], log10: [Math.log10, 1, 1], log2: [Math.log2, 1, 1],
      max: [Math.max, 1, 8], min: [Math.min, 1, 8], radians: [x => x * Math.PI / 180, 1, 1], round: [(x, d = 0) => Math.round(x * 10 ** d) / 10 ** d, 1, 2],
      sin: [x => Math.sin(toR(x)), 1, 1], sinh: [Math.sinh, 1, 1], sqrt: [x => { if (x < 0) throw new Error(BAD); return Math.sqrt(x); }, 1, 1],
      tan: [x => Math.tan(toR(x)), 1, 1], tanh: [Math.tanh, 1, 1] };
    const C = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };
    const t = src.replace(/\^/g, '**').match(/\d*\.?\d+(?:[eE][+-]?\d+)?|\d+\.|[A-Za-z_]\w*|\*\*|\/\/|[-+*/%(),]|\S/g) || [];
    let i = 0; const peek = () => t[i], eat = s => { if (t[i] !== s) throw new Error(BAD); i++; };
    const expr = () => { let a = term(); while (peek() === '+' || peek() === '-') a = ok(t[i++] === '+' ? a + term() : a - term()); return a; };
    const term = () => { let a = unary(); for (;;) { const o = peek(); if (!['*', '/', '//', '%'].includes(o)) return a; i++; const b = unary();
      if (o !== '*' && b === 0) throw new Error(BAD); a = ok(o === '*' ? a * b : o === '/' ? a / b : o === '//' ? Math.floor(a / b) : a - b * Math.floor(a / b)); } };
    const unary = () => peek() === '-' ? (i++, ok(-unary())) : peek() === '+' ? (i++, unary()) : power();
    const power = () => { const a = atom(); if (peek() !== '**') return a; i++; const b = unary(); if (Math.abs(b) > 1024) throw new Error(BAD); return ok(a ** b); };
    const atom = () => { const s = t[i++]; if (s === undefined) throw new Error(BAD);
      if (s === '(') { const a = expr(); eat(')'); return a; }
      if (/^[\d.]/.test(s)) return ok(Number(s));
      if (peek() === '(') { const f = F[s]; if (!f) throw new Error(BAD); i++; const args = []; if (peek() !== ')') { args.push(expr()); while (peek() === ',') { i++; args.push(expr()); } } eat(')');
        if (args.length < f[1] || args.length > f[2]) throw new Error(BAD); return ok(f[0](...args)); }
      if (s in C) return C[s]; throw new Error(BAD); };
    const value = expr(); if (i !== t.length) throw new Error(BAD);
    return { kind: "text", text: `${src} = ${String(value)}`, copyText: String(value), copy: true, download: true };
  },
  result: { kind: "text", text: "sqrt(2) * 20 = 28.284271247461902", copy: true, download: true },
  errors: ["Your expression could not be evaluated. Correct it and try again.", "Check the expression syntax, for example: sqrt(256) * 4 + 1.", "Enter an expression to calculate.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "units_convert",
  src: "index.html:2889 (calc-form-units), index.html:13386 runUnitCalculator, engine_units.py:589 convert_all + CONVERSION_TREES",
  lede: "Type a value with its unit, like 5 km or 72°F, and see it in every related unit at once.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "query", label: "Value and unit", type: "text", default: "5 km", maxLength: 64, help: "Type a number and a unit: 5 km, 72°F, 3.5 GB, 60 mph." }
  ],
  // 15 categories, detected in this order: Temperature, Length, Mass, Volume, Area, Speed, Time, Digital storage,
  // Energy, Power, Pressure, Force, Frequency, Angle, Typography.
  action: null, hiddenAction: "Convert",
  live: true,
  compute(v) {
    const D = [["length",false,[["meter","m",1],["millimeter","mm",0.001],["centimeter","cm",0.01],["kilometer","km",1000],["inch","in",0.0254],["foot","ft",0.3048],["yard","yd",0.9144],["mile","mi",1609.344],["Nautical Mile","nautical mile",1852]],{"meter":1,"m":1,"millimeter":0.001,"mm":0.001,"centimeter":0.01,"cm":0.01,"kilometer":1000,"km":1000,"inch":0.0254,"in":0.0254,"foot":0.3048,"ft":0.3048,"yard":0.9144,"yd":0.9144,"mile":1609.344,"mi":1609.344,"nautical_mile":1852}],["mass",false,[["gram","g",1],["milligram","mg",0.001],["kilogram","kg",1000],["ounce","oz",28.349523125],["pound","lb",453.59237],["tonne","tonne",1000000]],{"gram":1,"g":1,"milligram":0.001,"mg":0.001,"kilogram":1000,"kg":1000,"ounce":28.349523125,"oz":28.349523125,"pound":453.59237,"lb":453.59237,"tonne":1000000}],["volume",false,[["milliliter","ml",1],["liter","l",1000],["Cubic Meter","m3",1000000],["Teaspoon Us","tsp US",4.92892159375],["Tablespoon Us","tbsp US",14.78676478125],["Fluid Ounce Us","floz US",29.5735295625],["Cup Us","cup US",236.5882365],["Pint Us","pt US",473.176473],["Quart Us","qt US",946.352946],["Gallon Us","gal US",3785.411784],["Fluid Ounce Imperial","floz imp",28.4130625],["Pint Imperial","pt imp",568.26125],["Quart Imperial","qt imp",1136.5225],["Gallon Imperial","gal imp",4546.09]],{"milliliter":1,"millilitre":1,"ml":1,"liter":1000,"litre":1000,"l":1000,"cubic_centimeter":1,"cm3":1,"cubic_meter":1000000,"m3":1000000,"teaspoon_us":4.92892159375,"tsp_us":4.92892159375,"tablespoon_us":14.78676478125,"tbsp_us":14.78676478125,"fluid_ounce_us":29.5735295625,"floz_us":29.5735295625,"cup_us":236.5882365,"pint_us":473.176473,"pt_us":473.176473,"quart_us":946.352946,"qt_us":946.352946,"gallon_us":3785.411784,"gal_us":3785.411784,"fluid_ounce_imperial":28.4130625,"floz_imperial":28.4130625,"pint_imperial":568.26125,"pt_imperial":568.26125,"quart_imperial":1136.5225,"qt_imperial":1136.5225,"gallon_imperial":4546.09,"gal_imperial":4546.09}],["area",false,[["Square Meter","m2",1],["Square Kilometer","km2",1000000],["Square Centimeter","cm2",0.0001],["Square Millimeter","mm2",0.000001],["hectare","ha",10000],["acre","acre",4046.8564224],["Square Foot","ft2",0.09290304],["Square Yard","yd2",0.83612736],["Square Mile","mi2",2589988.110336]],{"square_meter":1,"m2":1,"sq_m":1,"square_kilometer":1000000,"km2":1000000,"sq_km":1000000,"square_centimeter":0.0001,"cm2":0.0001,"sq_cm":0.0001,"square_millimeter":0.000001,"mm2":0.000001,"sq_mm":0.000001,"hectare":10000,"ha":10000,"acre":4046.8564224,"square_foot":0.09290304,"ft2":0.09290304,"sq_ft":0.09290304,"square_yard":0.83612736,"yd2":0.83612736,"sq_yd":0.83612736,"square_mile":2589988.110336,"mi2":2589988.110336,"sq_mi":2589988.110336}],["speed",false,[["Meter Per Second","m/s",1],["Kilometer Per Hour","kph",1/3.6],["Mile Per Hour","mph",0.44704],["Foot Per Second","ft/s",0.3048],["knot","kt",1852/3600]],{"meter_per_second":1,"m_per_s":1,"m/s":1,"kilometer_per_hour":1/3.6,"km_per_h":1/3.6,"km/h":1/3.6,"kph":1/3.6,"mile_per_hour":0.44704,"mi_per_h":0.44704,"mph":0.44704,"foot_per_second":0.3048,"ft_per_s":0.3048,"knot":1852/3600,"knots":1852/3600,"kt":1852/3600}],["time",false,[["nanosecond","ns",1e-9],["microsecond","us",0.000001],["millisecond","ms",0.001],["second","s",1],["minute","min",60],["hour","h",3600],["day","d",86400],["week","wk",604800],["Year 365D","yr365",31536000]],{"nanosecond":1e-9,"ns":1e-9,"microsecond":0.000001,"us":0.000001,"millisecond":0.001,"ms":0.001,"second":1,"s":1,"minute":60,"min":60,"hour":3600,"h":3600,"day":86400,"d":86400,"week":604800,"wk":604800,"year_365d":31536000,"yr365":31536000}],["digital_storage",true,[["bit","b",0.125],["byte","B",1],["kB","kB",1000],["kb","kb",125],["MB","MB",1000000],["Mb","Mb",125000],["GB","GB",1000000000],["Gb","Gb",125000000],["TB","TB",1000000000000],["Tb","Tb",125000000000],["KiB","KiB",1024],["Kib","Kib",128],["MiB","MiB",1048576],["Mib","Mib",131072],["GiB","GiB",1073741824],["Gib","Gib",134217728],["TiB","TiB",1099511627776],["Tib","Tib",137438953472]],{"bit":0.125,"bits":0.125,"b":0.125,"byte":1,"bytes":1,"B":1,"kB":1000,"KB":1000,"kilobyte":1000,"kilobytes":1000,"kb":125,"kilobit":125,"kilobits":125,"MB":1000000,"megabyte":1000000,"megabytes":1000000,"Mb":125000,"megabit":125000,"megabits":125000,"GB":1000000000,"gigabyte":1000000000,"gigabytes":1000000000,"Gb":125000000,"gigabit":125000000,"gigabits":125000000,"TB":1000000000000,"terabyte":1000000000000,"terabytes":1000000000000,"Tb":125000000000,"terabit":125000000000,"terabits":125000000000,"KiB":1024,"kibibyte":1024,"kibibytes":1024,"Kib":128,"kibibit":128,"kibibits":128,"MiB":1048576,"mebibyte":1048576,"mebibytes":1048576,"Mib":131072,"mebibit":131072,"mebibits":131072,"GiB":1073741824,"gibibyte":1073741824,"gibibytes":1073741824,"Gib":134217728,"gibibit":134217728,"gibibits":134217728,"TiB":1099511627776,"tebibyte":1099511627776,"tebibytes":1099511627776,"Tib":137438953472,"tebibit":137438953472,"tebibits":137438953472}],["energy",true,[["joule","j",1],["kilojoule","kj",1000],["megajoule","MJ",1000000],["Watt Hour","wh",3600],["Kilowatt Hour","kwh",3600000],["Megawatt Hour","mwh",3600000000],["mJ","mJ",0.001],["calorie","cal",4.184],["Calorie 15C","cal15",4.1855],["Calorie It","cal it",4.1868],["kilocalorie","kcal",4184],["Btu It","btu",1055.05585262],["Btu Thermochemical","btu th",1054.35026444],["electronvolt","ev",1.602176634e-19]],{"joule":1,"j":1,"kilojoule":1000,"kj":1000,"megajoule":1000000,"watt_hour":3600,"wh":3600,"Wh":3600,"kilowatt_hour":3600000,"kwh":3600000,"kWh":3600000,"megawatt_hour":3600000000,"mwh":3600000000,"MWh":3600000000,"mJ":0.001,"MJ":1000000,"calorie":4.184,"cal":4.184,"calorie_th":4.184,"calorie_15c":4.1855,"cal15":4.1855,"calorie_it":4.1868,"cal_it":4.1868,"kilocalorie":4184,"kcal":4184,"btu_it":1055.05585262,"btu":1055.05585262,"btu_thermochemical":1054.35026444,"btu_th":1054.35026444,"electronvolt":1.602176634e-19,"ev":1.602176634e-19}],["power",true,[["watt","w",1],["milliwatt","mW",0.001],["kilowatt","kw",1000],["megawatt","MW",1000000],["gigawatt","gw",1000000000],["Mechanical Horsepower","hp",745.6998715822702],["Metric Horsepower","ps",735.49875],["Btu Per Hour","btu/h",0.2930710701722222]],{"watt":1,"w":1,"milliwatt":0.001,"kilowatt":1000,"kw":1000,"kW":1000,"megawatt":1000000,"MW":1000000,"mW":0.001,"gigawatt":1000000000,"gw":1000000000,"GW":1000000000,"mechanical_horsepower":745.6998715822702,"horsepower":745.6998715822702,"hp":745.6998715822702,"metric_horsepower":735.49875,"ps":735.49875,"btu_per_hour":0.2930710701722222,"btu/h":0.2930710701722222}],["pressure",true,[["pascal","pa",1],["kilopascal","kpa",1000],["megapascal","MPa",1000000],["mPa","mPa",0.001],["bar","bar",100000],["millibar","mbar",100],["atmosphere","atm",101325],["psi","psi",6894.757293168],["torr","torr",101325/760],["mmhg","mmhg",133.322387415],["Inch Of Mercury","inhg",3386.389]],{"pascal":1,"pa":1,"Pa":1,"kilopascal":1000,"kpa":1000,"kPa":1000,"megapascal":1000000,"MPa":1000000,"mPa":0.001,"bar":100000,"millibar":100,"mbar":100,"atmosphere":101325,"standard_atmosphere":101325,"atm":101325,"psi":6894.757293168,"pound_per_square_inch":6894.757293168,"torr":101325/760,"mmhg":133.322387415,"inch_of_mercury":3386.389,"inhg":3386.389}],["force",true,[["newton","n",1],["millinewton","mN",0.001],["kilonewton","kn",1000],["MN","MN",1000000],["dyne","dyn",0.00001],["Pound Force","lbf",4.4482216152605],["Kilogram Force","kgf",9.80665]],{"newton":1,"n":1,"N":1,"millinewton":0.001,"mN":0.001,"kilonewton":1000,"kn":1000,"kN":1000,"MN":1000000,"dyne":0.00001,"dyn":0.00001,"pound_force":4.4482216152605,"lbf":4.4482216152605,"kilogram_force":9.80665,"kgf":9.80665}],["frequency",true,[["hertz","hz",1],["millihertz","mHz",0.001],["kilohertz","khz",1000],["megahertz","MHz",1000000],["gigahertz","ghz",1000000000],["terahertz","thz",1000000000000],["Revolutions Per Minute","rpm",1/60]],{"hertz":1,"hz":1,"Hz":1,"millihertz":0.001,"mHz":0.001,"kilohertz":1000,"khz":1000,"kHz":1000,"megahertz":1000000,"MHz":1000000,"gigahertz":1000000000,"ghz":1000000000,"GHz":1000000000,"terahertz":1000000000000,"thz":1000000000000,"revolutions_per_minute":1/60,"rev_per_min":1/60,"rpm":1/60,"beats_per_minute":1/60,"bpm":1/60}],["angle",false,[["radian","rad",1],["degree","°",Math.PI/180],["arcminute","arcmin",Math.PI/10800],["arcsecond","arcsec",Math.PI/648000],["gradian","gon",Math.PI/200],["turn","rev",2*Math.PI]],{"radian":1,"radians":1,"rad":1,"degree":Math.PI/180,"degrees":Math.PI/180,"deg":Math.PI/180,"°":Math.PI/180,"arcminute":Math.PI/10800,"arcmin":Math.PI/10800,"arcsecond":Math.PI/648000,"arcsec":Math.PI/648000,"gradian":Math.PI/200,"gradians":Math.PI/200,"gon":Math.PI/200,"turn":2*Math.PI,"revolution":2*Math.PI,"rev":2*Math.PI}],["typography",false,[["pixel","px",1],["point","pt",4/3],["rem","em",16]],{"pixel":1,"px":1,"point":4/3,"pt":4/3,"rem":16,"em":16}]];
    const q = String(v.query ?? '');
    if (!q.trim()) throw new Error('Type a number and a unit, like 5 km or 72°F.');
    if (q.length > 64) throw new Error('Keep it under 64 characters, like 5 km.');
    const m = /^\s*([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*?)\s*$/.exec(q);
    if (!m) throw new Error('Start with a number, like 5 km or 72°F.');
    const value = Number(m[1].replace(/,/g, '')), unitText = m[2];
    if (!unitText.trim()) throw new Error('Add a unit after the number, like 5 km or 72°F.');
    const fmt = x => String(Number(Number(x).toPrecision(10))), cap = s => s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
    const TW = { c: 'Celsius', '°c': 'Celsius', '℃': 'Celsius', degc: 'Celsius', celsius: 'Celsius', centigrade: 'Celsius', f: 'Fahrenheit', '°f': 'Fahrenheit', '℉': 'Fahrenheit', degf: 'Fahrenheit', fahrenheit: 'Fahrenheit', k: 'Kelvin', kelvin: 'Kelvin', kelvins: 'Kelvin' };
    const sq = unitText.trim().toLowerCase().replace(/\s+/g, '').replace('degrees', 'deg').replace('degree', 'deg');
    if (TW[sq]) {
      const c = TW[sq] === 'Celsius' ? value : TW[sq] === 'Fahrenheit' ? (value - 32) * 5 / 9 : value - 273.15;
      if (c < -273.15 - 1e-10) throw new Error(`That's below absolute zero. The lowest is ${{ Kelvin: '0 K', Celsius: '−273.15 °C', Fahrenheit: '−459.67 °F' }[TW[sq]]}.`);
      const all = [['Celsius', '°C', Math.max(c, -273.15)], ['Fahrenheit', '°F', Math.max(c, -273.15) * 9 / 5 + 32], ['Kelvin', 'K', Math.max(c, -273.15) + 273.15]];
      return { kind: "list", title: `✓ Temperature · ${TW[sq]}`, items: all.filter(u => u[0] !== TW[sq]).map(u => ({ t: `${fmt(u[2])} ${u[1]}`, s: u[0] })), note: "Copy any row. Converts on this Mac.", copy: false, rowCopy: true, download: false };
    }
    const spaced = unitText.trim().replace(/\.$/, '').replace(/\s+/g, ' '), joined = spaced.replace(/ /g, '_'), lower = joined.toLowerCase().replace('metre', 'meter');
    const cands = [spaced, joined, lower, { feet: 'foot', square_feet: 'square_foot', sq_feet: 'square_foot' }[lower] || lower];
    if (lower.endsWith('es')) cands.push(lower.slice(0, -2)); if (lower.endsWith('s')) cands.push(lower.slice(0, -1));
    let hit = null;
    for (const cand of cands) { for (const d of D) { if (cand in d[3]) { hit = [d, d[3][cand]]; break; } if (!d[1] && cand.toLowerCase() in d[3]) { hit = [d, d[3][cand.toLowerCase()]]; break; } } if (hit) break; }
    if (!hit) {
      const folded = new Set(cands.map(c => c.toLowerCase())), found = new Map();
      for (const d of D) if (d[1]) for (const [key, f] of Object.entries(d[3])) if (folded.has(key.toLowerCase()) && !found.has(d[0] + f)) found.set(d[0] + f, [d, f, key]);
      const list = [...found.values()];
      if (list.length === 1 || (list.length && list.every(x => x[0][0] === 'digital_storage'))) { const best = list.sort((a, b) => b[1] - a[1])[0]; hit = [best[0], best[1]]; }
      else if (list.length > 1) throw new Error(`${spaced.slice(0, 24)} could mean ${[...new Set(list.map(x => x[2]))].sort().join(' or ')}. Type it with the right capitals.`);
      else throw new Error(`"${unitText.trim().slice(0, 24)}" isn't a unit this converter knows.`);
    }
    const [cat, factor] = hit, src = cat[2].find(u => u[2] === factor);
    if (Math.abs(value) > 1e100 || cat[2].some(u => Math.abs(value * factor / u[2]) > 1e100)) throw new Error('Conversion result exceeds the supported range');
    return { kind: "list", title: `✓ ${cap(cat[0])} · ${src[0]}`,
      items: cat[2].filter(u => u !== src).map(u => ({ t: `${fmt(value * factor / u[2])} ${u[1]}`, s: u[0].toLowerCase() === u[1].toLowerCase() ? '' : u[0] })),
      note: "Copy any row. Converts on this Mac.", copy: false, rowCopy: true, download: false };
  },
  result: { kind: "list", title: "✓ Length · kilometer", items: [{ t: "5000 m", s: "meter" }, { t: "5000000 mm", s: "millimeter" }, { t: "500000 cm", s: "centimeter" }, { t: "196850.3937 in", s: "inch" }, { t: "16404.19948 ft", s: "foot" }, { t: "5468.066492 yd", s: "yard" }, { t: "3.106855961 mi", s: "mile" }, { t: "2.699784017 nautical mile", s: "Nautical Mile" }], note: "Copy any row. Converts on this Mac.", copy: false, rowCopy: true, download: false },
  errors: ["\"xyz\" isn't a unit this converter knows.", "That's below absolute zero. The lowest is −459.67 °F.", "Type a number and a unit, like 5 km or 72°F.", "Keep it under 64 characters, like 5 km.", "Add a unit after the number, like 5 km or 72°F.", "Start with a number, like 5 km or 72°F.", "GB could mean GB or Gb. Type it with the right capitals.", "Conversion result exceeds the supported range", "Could not copy. Try again.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "color_converter",
  src: "index.html:1831 (tab-color), assets/officekit-color.js (pure model + page binding)",
  lede: "Paste any HEX, RGB, HSL or HSV colour and see every format at once, with a WCAG contrast check.",
  layout: "form", // real page uses the 'wide' tool layout: swatch column on the left, formats on the right
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "color", label: "Colour value", type: "text", default: "#1f6feb80", maxLength: 128, help: "Paste or type any format: HEX, rgb(), hsl() or hsv()." }
  ],
  action: null,
  live: true,
  compute(v) {
    const raw = String(v.color ?? '').trim(), sh = s => s.length > 32 ? s.slice(0, 31) + '…' : s;
    if (!raw) throw new Error('Type or paste a colour: HEX, rgb(), hsl() or hsv().');
    if (raw.length > 128) throw new Error("That's longer than 128 characters.");
    const hsl2 = (h, s, l) => { s /= 100; l /= 100; const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return [0, 8, 4].map(n => Math.round((l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))) * 255)); };
    const hsv2 = (h, s, x) => { s /= 100; x /= 100; return [5, 3, 1].map(n => { const k = (n + h / 60) % 6; return Math.round((x - x * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255); }); };
    let c, fmt, alpha = false;
    const hex = /^#?([0-9a-f]*)$/i.exec(raw);
    if (raw.startsWith('#') || /^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) {
      const d = raw.replace(/^#/, '');
      if (!hex) throw new Error(`${sh(raw)}: ${[...d].find(ch => !/[0-9a-f]/i.test(ch))} isn't a hex digit`);
      if (![3, 4, 6, 8].includes(d.length)) throw new Error(`${sh(raw)}: HEX needs 3, 4, 6 or 8 digits, not ${d.length}`);
      const f = d.length <= 4 ? [...d].map(ch => ch + ch).join('') : d;
      c = { r: parseInt(f.slice(0, 2), 16), g: parseInt(f.slice(2, 4), 16), b: parseInt(f.slice(4, 6), 16), a: f.length === 8 ? parseInt(f.slice(6), 16) / 255 : 1 }; fmt = 'HEX'; alpha = f.length === 8;
    } else {
      const call = /^([a-z]+)\s*\(([\s\S]*)\)\s*$/i.exec(raw);
      if (!call) throw new Error(`${sh(raw)} isn't a colour this reads. Use HEX, rgb(), hsl() or hsv().`);
      const name = call[1].toLowerCase(), fam = name.replace(/a$/, '').replace(/^hsb$/, 'hsv');
      if (!['rgb', 'hsl', 'hsv'].includes(fam)) throw new Error(`${sh(raw)}: ${name}() isn't supported. Use HEX, rgb(), hsl() or hsv().`);
      let [main, at = null] = call[2].split('/');
      const tk = main.includes(',') ? main.split(',').map(s => s.trim()) : main.trim().split(/\s+/).filter(Boolean);
      if (at === null && tk.length === 4) at = tk.pop();
      if (tk.length !== 3) throw new Error(`${name}() needs 3 values, plus an optional opacity`);
      const nums = tk.map(s => { const x = parseFloat(s); if (!Number.isFinite(x)) throw new Error(`${name}(): "${sh(s)}" isn't a number`); return { x, pct: s.endsWith('%') }; });
      let a = 1; if (at !== null) { at = at.trim(); a = at.endsWith('%') ? parseFloat(at) / 100 : parseFloat(at); if (!(a >= 0 && a <= 1)) throw new Error(`${name}(): opacity must be 0–1 or 0–100%, not ${at}`); alpha = true; }
      const rgb = fam === 'rgb' ? nums.map((n, i) => { const x = n.pct ? n.x * 2.55 : n.x; if (x < 0 || x > 255) throw new Error(`rgb(): ${['red', 'green', 'blue'][i]} must be 0–255, not ${tk[i]}`); return Math.round(x); })
        : (nums[0].x < 0 || nums[0].x > 360) ? (() => { throw new Error(`${fam}(): hue must be 0–360, not ${tk[0]}`); })() : (fam === 'hsl' ? hsl2 : hsv2)(nums[0].x, nums[1].x, nums[2].x);
      c = { r: rgb[0], g: rgb[1], b: rgb[2], a }; fmt = fam.toUpperCase();
    }
    const h2 = x => Math.min(255, Math.max(0, Math.round(x))).toString(16).padStart(2, '0').toUpperCase(), tail = c.a < 1 ? ` / ${Math.round(c.a * 100)}%` : '';
    const [R, G, B] = [c.r, c.g, c.b].map(x => x / 255), mx = Math.max(R, G, B), mn = Math.min(R, G, B), dl = mx - mn;
    let hue = dl === 0 ? 0 : mx === R ? ((G - B) / dl) % 6 : mx === G ? (B - R) / dl + 2 : (R - G) / dl + 4; hue *= 60; if (hue < 0) hue += 360;
    const L = (mx + mn) / 2, Sl = dl === 0 ? 0 : dl / (1 - Math.abs(2 * L - 1)), Sv = mx === 0 ? 0 : dl / mx, rd = x => Math.round(x);
    const lum = [R, G, B].map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4), Y = 0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2];
    const ratio = 1.05 / (Y + 0.05), badge = `${(Math.floor(ratio * 10) / 10).toFixed(1)} · ${ratio >= 4.5 ? 'AA' : 'Fail'}`, tr = (x, p) => String(Number(x.toFixed(p)));
    return { kind: "kv", title: `✓ ${fmt}${alpha ? ' with alpha' : ''}`,
      items: [["HEX", `#${h2(c.r)}${h2(c.g)}${h2(c.b)}${c.a < 1 ? h2(c.a * 255) : ''}`], ["RGB", `rgb(${c.r} ${c.g} ${c.b}${tail})`],
        ["HSL", `hsl(${rd(hue) % 360} ${rd(Sl * 100)}% ${rd(L * 100)}%${tail})`], ["HSV", `hsv(${rd(hue) % 360} ${rd(Sv * 100)}% ${rd(mx * 100)}%${tail})`],
        ["Swift", `Color(red: ${tr(R, 3)}, green: ${tr(G, 3)}, blue: ${tr(B, 3)}, opacity: ${tr(c.a, 2)})`],
        ["Text on this colour", badge], ["This colour on white", badge]],
      swatch: `rgb(${c.r} ${c.g} ${c.b} / ${c.a})`, opacity: Math.round(c.a * 100),
      note: "Contrast is for the solid colour (opacity ignored).", copy: true, download: false };
  },
  result: { kind: "kv", title: "✓ HEX with alpha", items: [["HEX", "#1F6FEB80"], ["RGB", "rgb(31 111 235 / 50%)"], ["HSL", "hsl(216 84% 52% / 50%)"], ["HSV", "hsv(216 87% 92% / 50%)"], ["Swift", "Color(red: 0.122, green: 0.435, blue: 0.922, opacity: 0.5)"], ["Text on this colour", "4.6 · AA"], ["This colour on white", "4.6 · AA"]], note: "Contrast is for the solid colour (opacity ignored).", copy: true, download: false },
  errors: ["#12: HEX needs 3, 4, 6 or 8 digits, not 2", "cmyk(0 0 0 0): cmyk() isn't supported. Use HEX, rgb(), hsl() or hsv().", "#12g: g isn't a hex digit", "rgb(): red must be 0–255, not 300", "hsl(): hue must be 0–360, not 400", "rgb(): opacity must be 0–1 or 0–100%, not 2", "That's longer than 128 characters.", "Could not copy. Try again."],
  custom: "color-picker",
  customNotes: [
    "Left column: a large swatch on a checkerboard showing the colour at its opacity, labelled '50% opaque' or 'Opaque'.",
    "Under the swatch: '◉ Pick from screen' (only in the desktop app; click anywhere on screen, Esc cancels) and 'Colours…', which opens the macOS colour panel.",
    "Opacity slider 0–100% (default 50%) rewrites the colour's alpha; Recent shows up to 12 colour chips you copied or picked (kept on this Mac), with 'Colours you copy or pick appear here.' when empty.",
    "Right column: one text field with a live format badge (e.g. '✓ HEX with alpha'); errors keep the last valid colour on screen and say so.",
    "Format rows HEX, RGB, HSL, HSV, Swift, each with a Copy link; clicking a row makes it the format the bottom 'Copy HEX' / 'Copy RGB'… button uses (remembered).",
    "Two contrast boxes: white text on the colour and the colour on white, each with a ratio badge like '4.6 · AA' or '3.1 · Fail' (AA = 4.5:1, rounded down).",
    "Info popover: accepts #RGB, #RGBA, #RRGGBB, #RRGGBBAA, rgb(), hsl(), hsv(); sRGB only, no named colours or CMYK; 'Clear recent' link.",
    "Bottom action bar: status 'Click a format to make it the one Copy uses' and one primary button, Copy HEX."
  ]
});

SPEC({
  id: "weighted_average",
  src: "index.html:2989 (calc-form-average), officekit-slice-calculators.js:231, routes/calculators.py:112, engine_calculators_extra.py:372",
  lede: "Mean of a pasted list, with optional weights and a rule for blank values.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "values", label: "Values", type: "textarea", default: "12\n15\n9", help: "Paste one value per line or separate them with commas. A blank line counts as a missing value." },
    { id: "weights", label: "Weights (optional, same count)", type: "textarea", default: "" },
    { id: "missing", label: "Blank values", type: "select", options: ["Reject the list", "Skip them"], default: "Reject the list" }
  ],
  action: null, hiddenAction: "Calculate average",
  live: true,
  compute(v) {
    const NUM = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
    const list = (raw, label) => { const t = String(raw ?? '').trim(); if (!t) throw new Error(`Enter at least one value for ${label}.`);
      return t.split(/\r?\n|,/).map((s, i) => { s = s.trim(); if (s === '') return null; if (!NUM.test(s)) throw new Error(`${label} item ${i + 1} must be a number.`); return Number(s); }); };
    if (!String(v.values ?? '').trim()) throw new Error('Fill in every field to see the result.');
    const vals = list(v.values, 'Values'), w = String(v.weights ?? '').trim() ? list(v.weights, 'Weights') : null;
    if (w && w.length !== vals.length) throw new Error('Add one weight for each value, or clear Weights to use a simple average.');
    if (vals.length > 10000) throw new Error('Provide between 1 and 10,000 values');
    const skip = v.missing === 'Skip them'; let sum = 0, tw = 0, used = 0, skipped = 0;
    vals.forEach((x, i) => {
      const wt = w ? w[i] : 1;
      if (x === null || wt === null) { if (!skip) throw new Error('Null values are not allowed under the reject policy'); skipped++; return; }
      if (Math.abs(x) > 1e12) throw new Error('Values must be between -1,000,000,000,000 and 1,000,000,000,000');
      if (wt < 0) throw new Error('Weights must not be negative');
      sum += x * wt; tw += wt; used++;
    });
    if (!used) throw new Error('No values remain after skipping missing values');
    if (tw === 0) throw new Error('At least one weight must be greater than zero');
    const q = x => Math.round(x * 1e10) / 1e10;
    const items = [["Mean", String(q(sum / tw))], ["Values used", String(used)], ["Blank values skipped", String(skipped)]];
    if (w) items.push(["Total weight", String(q(tw))]);
    return { kind: "kv", title: "Latest result", items, copy: true, download: true };
  },
  result: { kind: "kv", title: "Latest result", items: [["Mean", "12"], ["Values used", "3"], ["Blank values skipped", "0"]], copy: true, download: true },
  errors: ["Add one weight for each value, or clear Weights to use a simple average.", "Null values are not allowed under the reject policy", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "fractions_ratios",
  src: "index.html:3010 (calc-form-fractions), officekit-slice-calculators.js:264, routes/calculators.py:156, engine_calculators_extra.py:423",
  lede: "Simplify, add, subtract, multiply or divide exact fractions, with mixed-number and decimal forms.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "op", label: "Operation", type: "select", options: ["Simplify", "Add", "Subtract", "Multiply", "Divide"], default: "Add" },
    { id: "ln", label: "First numerator", type: "number", default: 1, step: 1 },
    { id: "ld", label: "First denominator", type: "number", default: 2, step: 1 },
    { id: "rn", label: "Second numerator", type: "number", default: 1, step: 1, showIf: { field: "op", is: ["Add", "Subtract", "Multiply", "Divide"] } },
    { id: "rd", label: "Second denominator", type: "number", default: 3, step: 1, showIf: { field: "op", is: ["Add", "Subtract", "Multiply", "Divide"] } }
  ],
  action: null, hiddenAction: "Calculate fraction",
  live: true,
  compute(v) {
    const op = v.op || 'Add';
    const int = (x, l) => { if (x === '' || x == null) throw new Error('Fill in every field to see the result.'); const n = Number(x); if (!Number.isFinite(n)) throw new Error(`${l} must be a number.`); if (!Number.isInteger(n)) throw new Error(`${l} must be a whole number.`); if (Math.abs(n) > 1e12) throw new Error('Fraction parts must be between -1,000,000,000,000 and 1,000,000,000,000'); return BigInt(n); };
    const g = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
    const mk = (n, d) => { if (d === 0n) throw new Error('Denominator must not be zero'); if (d < 0n) { n = -n; d = -d; } const k = g(n, d) || 1n; return [n / k, d / k]; };
    let [n, d] = mk(int(v.ln, 'Numerator'), int(v.ld, 'Denominator'));
    if (op !== 'Simplify') {
      const [b, e] = mk(int(v.rn, 'Numerator'), int(v.rd, 'Denominator'));
      if (op === 'Add') [n, d] = mk(n * e + b * d, d * e); else if (op === 'Subtract') [n, d] = mk(n * e - b * d, d * e);
      else if (op === 'Multiply') [n, d] = mk(n * b, d * e); else { if (b === 0n) throw new Error('Cannot divide by a zero fraction'); [n, d] = mk(n * e, d * b); }
    }
    const neg = n < 0n, an = neg ? -n : n, whole = an / d, rem = an % d;
    const mixed = rem === 0n ? (neg && whole ? '-' : '') + whole : whole === 0n ? `${neg ? '-' : ''}${rem}/${d}` : `${neg ? '-' : ''}${whole} ${rem}/${d}`;
    // decimal: 20 significant digits, half-up (Python Decimal prec 20, format 'f')
    let k = 0n; if (whole > 0n) k = BigInt(Math.max(0, 20 - String(whole).length)); else { let z = 0n, r = rem * 10n; while (r < d) { r *= 10n; z++; } k = z + 20n; }
    const full = an * 10n ** k; let Q = full / d; const R = full % d; if (R !== 0n && 2n * R >= d) Q += 1n;
    let s = Q.toString().padStart(Number(k) + 1, '0'); if (k > 0n) s = s.slice(0, s.length - Number(k)) + '.' + s.slice(s.length - Number(k));
    if (R === 0n && s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return { kind: "kv", items: [["Simplified fraction", `${n}/${d}`], ["Mixed number", mixed], ["Decimal", (neg ? '-' : '') + s], ["Whole number", d === 1n ? 'Yes' : 'No']], copy: true, download: true };
  },
  result: { kind: "kv", items: [["Simplified fraction", "5/6"], ["Mixed number", "5/6"], ["Decimal", "0.83333333333333333333"], ["Whole number", "No"]], copy: true, download: true },
  errors: ["Denominator must not be zero", "Cannot divide by a zero fraction", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "roi",
  src: "index.html:2977 (calc-form-roi), officekit-slice-calculators.js:192, routes/calculators.py:190, engine_calculators_extra.py:452",
  lede: "Net gain and return on investment for one purchase or project. Fees are added to the cost. This is not annualised; use Growth rate (CAGR) for a yearly rate.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "invested", label: "Amount invested", type: "number", default: 1000, min: 0.000000000001, max: 1e12 },
    { id: "returned", label: "Amount returned", type: "number", default: 1250, min: 0, max: 1e12 },
    { id: "fees", label: "Fees (optional)", type: "number", default: 25, min: 0, max: 1e12 }
  ],
  action: null, hiddenAction: "Calculate ROI",
  live: true,
  compute(v) {
    const req = (x, l) => { if (x === '' || x == null) throw new Error('Fill in every field to see the result.'); const n = Number(x); if (!Number.isFinite(n)) throw new Error(`${l} must be a number.`); return n; };
    const I = req(v.invested, 'Amount invested'), R = req(v.returned, 'Amount returned'), F = v.fees === '' || v.fees == null ? 0 : req(v.fees, 'Fees');
    if (I <= 0) throw new Error('Initial investment must be greater than $0.');
    if (I > 1e12) throw new Error('Invested amount must be greater than 0 and no more than 1,000,000,000,000');
    if (R < 0 || R > 1e12) throw new Error('Returned amount must be between 0 and 1,000,000,000,000');
    if (F < 0 || F > 1e12) throw new Error('Fees must be between 0 and 1,000,000,000,000');
    const r2 = x => Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7) / 100, cost = I + F, gain = R - cost;
    return { kind: "kv", items: [["Net gain", String(r2(gain))], ["Return on investment", `${r2(gain / cost * 100)}%`], ["Total cost including fees", String(r2(cost))]],
      note: "This is not annualised; use Growth rate (CAGR) for a yearly rate.", copy: true, download: true };
  },
  result: { kind: "kv", items: [["Net gain", "225"], ["Return on investment", "21.95%"], ["Total cost including fees", "1025"]], copy: true, download: true },
  errors: ["Initial investment must be greater than $0.", "ROI compares gain with the initial investment. Enter a positive starting amount to continue.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "cagr",
  src: "index.html:2983 (calc-form-cagr), officekit-slice-calculators.js:212, routes/calculators.py:219, engine_calculators_extra.py:482",
  lede: "Compound annual growth rate from a start value, an end value and the number of years (decimals allowed).",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "start", label: "Start value", type: "number", default: 10000, min: 0.000000000001 },
    { id: "end", label: "End value", type: "number", default: 16000, min: 0 },
    { id: "years", label: "Years (above 0 to 100)", type: "number", default: 5, min: 0.000001, max: 100, help: "Decimals allowed." }
  ],
  action: null, hiddenAction: "Calculate growth rate",
  live: true,
  compute(v) {
    const req = (x, l) => { if (x === '' || x == null) throw new Error('Fill in every field to see the result.'); const n = Number(x); if (!Number.isFinite(n)) throw new Error(`${l} must be a number.`); return n; };
    const S = req(v.start, 'Start value'), E = req(v.end, 'End value'), Y = req(v.years, 'Years');
    if (Y <= 0) throw new Error('Enter a number of years greater than zero.');
    if (S <= 0 || S > 1e12) throw new Error('Start value must be greater than 0 and no more than 1,000,000,000,000');
    if (E < 0 || E > 1e12) throw new Error('End value must be between 0 and 1,000,000,000,000');
    if (Y > 100) throw new Error('Years must be greater than 0 and no more than 100');
    const m = E / S, pct = (Math.pow(m, 1 / Y) - 1) * 100;
    return { kind: "kv", items: [["Annual growth rate", `${Math.sign(pct) * Math.round(Math.abs(pct) * 100 + 1e-7) / 100}%`], ["Growth multiple", String(Math.round(m * 1e10) / 1e10)]], copy: true, download: true };
  },
  result: { kind: "kv", items: [["Annual growth rate", "9.86%"], ["Growth multiple", "1.6"]], copy: true, download: true },
  errors: ["Enter a number of years greater than zero.", "CAGR needs a positive time period. Update Number of years to continue.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "date_difference",
  src: "index.html:3030 (calc-form-date-difference), officekit-slice-calculators.js:306, routes/calculators.py:253, engine_calculators_extra.py:509",
  lede: "Days between two calendar dates, with a years, months and days breakdown.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "start", label: "Start date", type: "date", default: "2024-01-15" },
    { id: "end", label: "End date", type: "date", default: "2026-10-22" },
    { id: "inclusive", label: "Count the end date too", type: "toggle", default: false }
  ],
  action: null, hiddenAction: "Calculate difference",
  live: true,
  compute(v) {
    const parse = (s, l) => { if (!s) throw new Error('Fill in every field to see the result.'); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`${l} needs a calendar date.`);
      const [y, m, d] = s.split('-').map(Number), t = Date.UTC(y, m - 1, d), x = new Date(t);
      if (x.getUTCDate() !== d || x.getUTCMonth() !== m - 1 || s < '1600-01-01' || s > '2400-12-31') throw new Error('Dates must be valid YYYY-MM-DD values between 1600-01-01 and 2400-12-31'); return [y, m, d]; };
    const a = parse(v.start, 'Start date'), b = parse(v.end, 'End date'), day = p => Date.UTC(p[0], p[1] - 1, p[2]) / 864e5;
    const raw = day(b) - day(a), dir = raw === 0 ? 'same' : raw > 0 ? 'forward' : 'backward';
    const days = v.inclusive ? raw + (raw >= 0 ? 1 : -1) : raw;
    const [lo, hi] = raw >= 0 ? [a, b] : [b, a];
    const add = (p, n) => { const yi = Math.floor((p[1] - 1 + n) / 12), mi = (p[1] - 1 + n) - yi * 12, y = p[0] + yi, last = new Date(Date.UTC(y, mi + 1, 0)).getUTCDate(); return [y, mi + 1, Math.min(p[2], last)]; };
    let tm = (hi[0] - lo[0]) * 12 + (hi[1] - lo[1]); if (day(add(lo, tm)) > day(hi)) tm--;
    const rem = day(hi) - day(add(lo, tm)), mag = Math.abs(raw);
    return { kind: "kv", title: "Difference", items: [["Days between", String(days)], ["Direction", dir], ["Years, months and days", `${Math.floor(tm / 12)} years, ${tm % 12} months, ${rem} days`], ["Weeks and days", `${Math.floor(mag / 7)} weeks, ${mag % 7} days`]],
      note: "Calendar dates only; no time of day or time zone.", copy: true, download: true };
  },
  result: { kind: "kv", title: "Difference", items: [["Days between", "1011"], ["Direction", "forward"], ["Years, months and days", "2 years, 9 months, 7 days"], ["Weeks and days", "144 weeks, 3 days"]], copy: true, download: true },
  errors: ["Dates must be valid YYYY-MM-DD values between 1600-01-01 and 2400-12-31", "Start date needs a calendar date.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "age_calculator",
  src: "index.html:3037 (calc-form-age), officekit-slice-calculators.js:324, 846 (as-of defaults to today), engine_calculators_extra.py:540",
  lede: "Exact age on a chosen date in years, months and days, plus the next birthday.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "birth", label: "Date of birth", type: "date", default: "1990-06-15" },
    { id: "asOf", label: "Age on this date", type: "date", default: "", help: "The default date is today on this Mac." }
  ],
  action: null, hiddenAction: "Calculate age",
  live: true,
  compute(v) {
    const today = () => { const t = new Date(), p = n => String(n).padStart(2, '0'); return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`; };
    const parse = s => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) throw new Error('Fill in every field to see the result.'); const [y, m, d] = s.split('-').map(Number), x = new Date(Date.UTC(y, m - 1, d));
      if (x.getUTCDate() !== d || s < '1600-01-01' || s > '2400-12-31') throw new Error('Dates must be valid YYYY-MM-DD values between 1600-01-01 and 2400-12-31'); return [y, m, d]; };
    const b = parse(v.birth), o = parse(v.asOf || today()), day = p => Date.UTC(p[0], p[1] - 1, p[2]) / 864e5;
    if (day(b) > day(o)) throw new Error('Choose a date on or after the date of birth.');
    const add = (p, n) => { const yi = Math.floor((p[1] - 1 + n) / 12), mi = (p[1] - 1 + n) - yi * 12, y = p[0] + yi, last = new Date(Date.UTC(y, mi + 1, 0)).getUTCDate(); return [y, mi + 1, Math.min(p[2], last)]; };
    let tm = (o[0] - b[0]) * 12 + (o[1] - b[1]); if (day(add(b, tm)) > day(o)) tm--;
    const ann = y => (b[1] === 2 && b[2] === 29 && new Date(Date.UTC(y, 1, 29)).getUTCMonth() !== 1) ? [y, 2, 28] : [y, b[1], b[2]];
    let next = ann(o[0]); if (day(next) < day(o)) next = ann(o[0] + 1);
    const iso = p => `${p[0]}-${String(p[1]).padStart(2, '0')}-${String(p[2]).padStart(2, '0')}`;
    return { kind: "kv", items: [["Age", `${Math.floor(tm / 12)} years, ${tm % 12} months, ${day(o) - day(add(b, tm))} days`], ["Total days lived", String(day(o) - day(b))], ["Next birthday", iso(next)], ["Days until next birthday", String(day(next) - day(o))]],
      note: "A 29 February birthday falls on 28 February in common years.", copy: true, download: true };
  },
  result: { kind: "kv", items: [["Age", "36 years, 6 months, 3 days"], ["Total days lived", "13335"], ["Next birthday", "2027-06-15"], ["Days until next birthday", "179"]], copy: true, download: true },
  errors: ["Choose a date on or after the date of birth.", "Result appears here after you correct the date. Your dates are kept.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "business_days",
  src: "index.html:3043 (calc-form-business-days), officekit-slice-calculators.js:342, routes/calculators.py:324, engine_calculators_extra.py:559",
  lede: "Working days between two dates, excluding the weekend you choose and any holidays you list.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "start", label: "Start date", type: "date", default: "2026-03-02" },
    { id: "end", label: "End date", type: "date", default: "2026-03-31" },
    { id: "inclusive", label: "Count the start and end dates", type: "toggle", default: true },
    { id: "weekend", label: "Weekend", type: "select", options: ["Saturday and Sunday", "Friday and Saturday", "Sunday only", "No weekend days"], default: "Saturday and Sunday", group: "Weekend and holidays" },
    { id: "holidays", label: "Holidays you observe (one date per line)", type: "textarea", default: "", placeholder: "2026-03-17", group: "Weekend and holidays" }
  ],
  action: null, hiddenAction: "Calculate business days",
  live: true,
  compute(v) {
    const parse = s => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null; const [y, m, d] = s.split('-').map(Number), x = new Date(Date.UTC(y, m - 1, d));
      return x.getUTCDate() === d && x.getUTCMonth() === m - 1 && s >= '1600-01-01' && s <= '2400-12-31' ? Date.UTC(y, m - 1, d) / 864e5 : null; };
    if (!v.start || !v.end) throw new Error('Fill in every field to see the result.');
    const a = parse(v.start), b = parse(v.end);
    if (a === null || b === null) throw new Error('Dates must be valid YYYY-MM-DD values between 1600-01-01 and 2400-12-31');
    if (b < a) throw new Error('End date must not be before start date');
    const lines = String(v.holidays ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const hol = lines.map(s => { const h = parse(s); if (h === null) throw new Error('Enter real dates as YYYY-MM-DD between 1600-01-01 and 2400-12-31.'); return h; });
    if (hol.length > 1000) throw new Error('Provide no more than 1,000 holiday dates');
    const wk = { 'Saturday and Sunday': [5, 6], 'Friday and Saturday': [4, 5], 'Sunday only': [6], 'No weekend days': [] }[v.weekend || 'Saturday and Sunday'];
    const pyDay = t => (new Date(t * 864e5).getUTCDay() + 6) % 7; // Monday = 0
    const span = b - a + (v.inclusive === false ? 0 : 1);
    if (span > 36600) throw new Error('The date range must not exceed 36,600 days');
    let weekend = 0; for (let i = 0; i < span; i++) if (wk.includes(pyDay(a + i))) weekend++;
    const uniq = [...new Set(hol)]; let ex = 0, onWk = 0, out = 0;
    for (const h of uniq) { if (h - a < 0 || h - a >= span) out++; else if (wk.includes(pyDay(h))) onWk++; else ex++; }
    return { kind: "kv", title: "Latest result", items: [["Business days", String(span - weekend - ex)], ["Calendar days", String(span)], ["Weekend days", String(weekend)], ["Holidays excluded", String(ex)], ["Holidays on a weekend", String(onWk)], ["Holidays outside the range", String(out)], ["Duplicate holidays ignored", String(hol.length - uniq.length)]], copy: true, download: true };
  },
  result: { kind: "kv", title: "Latest result", items: [["Business days", "22"], ["Calendar days", "30"], ["Weekend days", "8"], ["Holidays excluded", "0"], ["Holidays on a weekend", "0"], ["Holidays outside the range", "0"], ["Duplicate holidays ignored", "0"]], copy: true, download: true },
  errors: ["Enter real dates as YYYY-MM-DD between 1600-01-01 and 2400-12-31.", "End date must not be before start date", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "work_hours",
  src: "index.html:3051 (calc-form-work-hours), officekit-slice-calculators.js:128 readWorkRows, 371, engine_calculators_extra.py:613",
  lede: "Hours worked across shifts, minus breaks, with overnight shifts, weekly totals and optional daylight-saving rules.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "rows", label: "Shifts", type: "textarea", default: "2026-03-02 09:00 17:30 30\n2026-03-03 22:00 06:00 0",
      help: "One shift per line: date start end break-minutes, for example 2026-03-02 09:00 17:30 30. Times use 24-hour HH:MM. An end time before the start time is an overnight shift." },
    { id: "zone", label: "Time zone for daylight-saving rules (optional)", type: "text", default: "", placeholder: "For example Europe/London" }
  ],
  action: null, hiddenAction: "Calculate work hours",
  live: true,
  compute(v) {
    const lines = String(v.rows ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!lines.length) throw new Error('Fill in every field to see the result.');
    if (lines.length > 400) throw new Error('Provide between 1 and 400 rows');
    const zone = String(v.zone ?? '').trim() || null;
    if (zone) { try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { throw new Error('Time zone must be a known IANA name'); } }
    const wall = (t, z) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value])); return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute); };
    const utc = (d, mins, z) => { const w = d + mins * 6e4, c = [-24, -12, -6, -3, -1, 0, 1, 3, 6, 12, 24].map(h => w - (wall(w + h * 36e5, z) - (w + h * 36e5))).filter(t => wall(t, z) === w); return c.length ? Math.min(...c) : null; };
    let total = 0; const weeks = {};
    lines.forEach((line, i) => {
      const parts = line.split(/\s+/), n = i + 1, date = /^\d{4}-\d{2}-\d{2}$/.test(parts[0]) ? parts.shift() : null;
      if (parts.length < 2 || parts.length > 3) throw new Error(`Shift ${n} needs a start time, an end time and optional break minutes.`);
      const [s, e, br = '0'] = parts;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(e)) throw new Error(`Shift ${n} times use the form HH:MM.`);
      if (!/^\d+$/.test(br) || +br > 1440) throw new Error(`Shift ${n} break must be whole minutes.`);
      if (zone && !date) throw new Error('A time zone needs a date on every row');
      const sm = s.slice(0, 2) * 60 + +s.slice(3), em = e.slice(0, 2) * 60 + +e.slice(3), night = em <= sm;
      let elapsed = em - sm + (night ? 1440 : 0);
      if (zone) { const d0 = Date.parse(date + 'T00:00:00Z'), a = utc(d0, sm, zone), b = utc(d0 + (night ? 864e5 : 0), em, zone); if (a === null || b === null) throw new Error(`row ${n}: this local time does not exist in the time zone`); elapsed = (b - a) / 6e4; }
      if (+br >= elapsed) throw new Error(`Shift ${n}: Break must be shorter than the shift`);
      const worked = elapsed - br; total += worked;
      if (date) { const t = new Date(date + 'T00:00:00Z'), dn = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - dn + 3); const y = t.getUTCFullYear(), j4 = new Date(Date.UTC(y, 0, 4)), wkn = 1 + Math.round(((t - j4) / 864e5 - 3 + (j4.getUTCDay() + 6) % 7) / 7);
        const key = `${y}-W${String(wkn).padStart(2, '0')}`; weeks[key] = (weeks[key] || 0) + worked; }
    });
    const items = [["Total hours", String(Math.round(total / 60 * 100) / 100)], ["Total minutes", String(total)]];
    for (const k of Object.keys(weeks).sort()) items.push([`Week ${k}`, `${weeks[k]} minutes`]);
    return { kind: "kv", items: items.slice(0, 8), copy: true, download: true };
  },
  result: { kind: "kv", items: [["Total hours", "16"], ["Total minutes", "960"], ["Week 2026-W10", "960 minutes"]], copy: true, download: true },
  errors: ["Shift 1 times use the form HH:MM.", "Shift 2: Break must be shorter than the shift", "Shift 1 break must be whole minutes.", "Fix the marked shift row. Your entries are kept.", "row 1: this local time does not exist in the time zone", "A time zone needs a date on every row", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "time_zone_converter",
  src: "index.html:3058 (calc-form-time-zones), officekit-slice-calculators.js:405, routes/calculators.py:436, engine_calculators_extra.py:679",
  lede: "Convert a local date and time to other zones, using that date's daylight-saving rules.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "date", label: "Date", type: "date", default: "2026-03-08" },
    { id: "time", label: "Time", type: "text", default: "01:30", placeholder: "HH:MM" },
    { id: "fold", label: "Which 01:30", type: "seg", options: ["Earlier (before clocks go back)", "Later"], default: null, hidden: true,
      help: "Appears only when the time happens twice because clocks go back." },
    { id: "from", label: "From zone", type: "text", default: "America/New_York", help: "IANA names such as Europe/London (suggestions list every zone)." },
    { id: "to", label: "To zones (one per line, up to 10)", type: "textarea", default: "Europe/London\nAsia/Tokyo" }
  ],
  action: null, hiddenAction: "Convert time",
  live: true,
  compute(v) {
    const zones = String(v.to ?? '').split(/\r?\n|,/).map(s => s.trim()).filter(Boolean);
    if (!v.date || !v.time) throw new Error('Fill in every field to see the result.');
    if (!String(v.from ?? '').trim()) throw new Error('Choose the time zone the time is in.');
    if (!zones.length) throw new Error('Add at least one zone to convert to.');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time)) throw new Error('Time needs the form HH:MM.');
    const [y, m, d] = v.date.split('-').map(Number);
    if (y < 1900 || y > 2100) throw new Error('Conversion dates must be between 1900-01-01 and 2100-12-31');
    if (zones.length > 10) throw new Error('Provide between 1 and 10 target zones');
    const from = v.from.trim();
    for (const z of [from, ...zones]) { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); } catch { throw new Error('Time zone must be a known IANA name'); } }
    const parts = (t, z) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
    const wall = (t, z) => { const p = parts(t, z); return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute); };
    const w = Date.UTC(y, m - 1, d, +v.time.slice(0, 2), +v.time.slice(3));
    const cands = [...new Set([-24, -12, -6, -3, -1, 0, 1, 3, 6, 12, 24].map(h => w - (wall(w + h * 36e5, from) - (w + h * 36e5))))].filter(t => wall(t, from) === w).sort((a, b) => a - b);
    if (!cands.length) throw new Error(`${v.time} does not exist on this date in this zone because clocks go forward. Choose another time.`);
    if (cands.length > 1 && !v.fold) throw new Error(`${v.time} happens twice on ${v.date} in this zone because clocks go back. Choose which one you mean.`);
    const t = cands.length > 1 && v.fold === 'Later' ? cands[1] : cands[0];
    const off = z => { const mins = (wall(t, z) - t) / 6e4, a = Math.abs(mins); return `${mins < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`; };
    const abbr = z => { for (const loc of ['en-US', 'en-GB', 'en-AU', 'en-IN', 'ja-JP']) { const n = new Intl.DateTimeFormat(loc, { timeZone: z, timeZoneName: 'short' }).formatToParts(new Date(t)).find(x => x.type === 'timeZoneName')?.value; if (n && !/^(GMT|UTC)[+-−]/.test(n)) return n === 'UTC' && z !== 'UTC' ? 'GMT' : n; } const o = off(z); return o.endsWith(':00') ? o.slice(0, 3) : o.replace(':', ''); };
    const local = z => { const p = parts(t, z); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
    const items = [["Source time", `${v.date}T${v.time} ${abbr(from)} (UTC${off(from)})`], ["UTC", new Date(t).toISOString().slice(0, 16) + ':00Z']];
    for (const z of zones) { const shift = Math.round((Date.parse(local(z).slice(0, 10)) - Date.UTC(y, m - 1, d)) / 864e5); items.push([z, `${local(z)} ${abbr(z)} (UTC${off(z)})${shift ? ` · ${shift > 0 ? '+' : ''}${shift} day` : ''}`]); }
    return { kind: "kv", items: items.slice(0, 8), copy: true, download: true };
  },
  result: { kind: "kv", items: [["Source time", "2026-03-08T01:30 EST (UTC-05:00)"], ["UTC", "2026-03-08T06:30:00Z"], ["Europe/London", "2026-03-08T06:30 GMT (UTC+00:00)"], ["Asia/Tokyo", "2026-03-08T15:30 JST (UTC+09:00)"]], copy: true, download: true },
  errors: ["02:30 does not exist on this date in this zone because clocks go forward. Choose another time.", "01:30 happens twice on 2026-11-01 in this zone because clocks go back. Choose which one you mean.", "Choose the time zone the time is in.", "Add at least one zone to convert to.", "Time zone must be a known IANA name", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "quadratic_solver",
  src: "index.html:3065 (calc-form-quadratic), officekit-slice-calculators.js:460, routes/calculators.py:473, engine_calculators_extra.py:739",
  lede: "Solves a x² + b x + c = 0 with real or complex roots and checks each root by substitution.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "a", label: "a", type: "number", default: 1 },
    { id: "b", label: "b", type: "number", default: -3 },
    { id: "c", label: "c", type: "number", default: 2 }
  ],
  action: null, hiddenAction: "Solve equation",
  live: true,
  compute(v) {
    const req = (x, l) => { if (x === '' || x == null) throw new Error('Fill in every field to see the result.'); const n = Number(x); if (!Number.isFinite(n)) throw new Error(`${l} must be a number.`); if (Math.abs(n) > 1e12) throw new Error('Coefficients must be between -1,000,000,000,000 and 1,000,000,000,000'); return n; };
    const a = req(v.a, 'a'), b = req(v.b, 'b'), c = req(v.c, 'c'), q = x => Math.round(x * 1e10) / 1e10 + 0;
    let kind, disc = null, roots = [];
    if (a === 0) { if (b !== 0) { kind = 'linear'; roots = [[-c / b, 0]]; } else kind = c === 0 ? 'all_numbers' : 'no_solution'; }
    else {
      disc = b * b - 4 * a * c;
      if (disc > 0) { kind = 'two_real'; const s = -(b + (b >= 0 ? 1 : -1) * Math.sqrt(disc)) / 2; roots = [[s / a, 0], [c / s, 0]].sort((x, y) => x[0] - y[0]); }
      else if (disc === 0) { kind = 'repeated_real'; roots = [[-b / (2 * a), 0]]; }
      else { kind = 'complex_pair'; const re = -b / (2 * a), im = Math.sqrt(-disc) / Math.abs(2 * a); roots = [[re, -im], [re, im]]; }
    }
    let maxRes = 0;
    for (const [re0, im0] of roots) { const re = q(re0), im = q(im0), rv = a * (re * re - im * im) + b * re + c, iv = 2 * a * re * im + b * im; maxRes = Math.max(maxRes, Math.hypot(rv, iv)); }
    const fr = ([re, im]) => q(im) === 0 ? String(q(re)) : `${q(re)} ${im < 0 ? '-' : '+'} ${Math.abs(q(im))}i`;
    const KIND = { two_real: 'Two real roots', repeated_real: 'One repeated real root', complex_pair: 'Complex conjugate pair', linear: 'Linear (a = 0)', all_numbers: 'Every number is a solution', no_solution: 'No solution' };
    return { kind: "kv", items: [["Type", KIND[kind]], ...(disc === null ? [] : [["Discriminant", String(q(disc))]]), ["Roots", roots.length ? roots.map(fr).join(' and ') : 'None'], ["Largest residual check", String(q(maxRes))]], copy: true, download: true };
  },
  result: { kind: "kv", items: [["Type", "Two real roots"], ["Discriminant", "1"], ["Roots", "1 and 2"], ["Largest residual check", "0"]], copy: true, download: true },
  errors: ["Coefficients must be between -1,000,000,000,000 and 1,000,000,000,000", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "gcd_lcm",
  src: "index.html:3016 (calc-form-gcd-lcm), officekit-slice-calculators.js:286, routes/calculators.py:499, engine_calculators_extra.py:793",
  lede: "Greatest common divisor and least common multiple of two to one hundred whole numbers.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "ints", label: "Whole numbers", type: "textarea", default: "48\n180\n36", help: "Two to one hundred whole numbers, separated by commas or new lines. Zero is allowed; a list containing zero has an LCM of zero." }
  ],
  action: null, hiddenAction: "Calculate GCD and LCM",
  live: true,
  compute(v) {
    const t = String(v.ints ?? '').trim();
    if (!t) throw new Error('Fill in every field to see the result.');
    const nums = t.split(/\r?\n|,/).map((s, i) => { s = s.trim(); if (s === '') throw new Error(`Whole numbers item ${i + 1} is blank.`);
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) throw new Error(`Whole numbers item ${i + 1} must be a number.`);
      const n = Number(s); if (!Number.isInteger(n)) throw new Error('Whole numbers must be whole numbers.'); if (Math.abs(n) > 1e12) throw new Error('Integers must be between -1,000,000,000,000 and 1,000,000,000,000'); return BigInt(Math.abs(n)); });
    if (nums.length < 2 || nums.length > 100) throw new Error('Provide between 2 and 100 integers');
    const g = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
    const gcd = nums.reduce(g), lcm = nums.reduce((a, b) => (a === 0n || b === 0n) ? 0n : a / g(a, b) * b);
    return { kind: "kv", items: [["Greatest common divisor", gcd.toString()], ["Least common multiple", lcm.toString()], ["Numbers", String(nums.length)]], copy: true, download: true };
  },
  result: { kind: "kv", items: [["Greatest common divisor", "12"], ["Least common multiple", "720"], ["Numbers", "3"]], copy: true, download: true },
  errors: ["Provide between 2 and 100 integers", "Whole numbers must be whole numbers.", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "descriptive_statistics",
  src: "index.html:3024 (calc-form-statistics), officekit-slice-calculators.js:293, routes/calculators.py:541, engine_calculators_extra.py:811",
  lede: "Mean, median, modes, range, variance and standard deviation for a sample or a whole population.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "values", label: "Values (up to 10,000)", type: "textarea", default: "2, 4, 4, 4, 5, 5, 7, 9" },
    { id: "kind", label: "Data is", type: "seg", options: ["Sample", "Whole population"], default: "Sample", help: "Choose sample for a subset of a larger group, population for the whole group." }
  ],
  action: null, hiddenAction: "Calculate statistics",
  live: true,
  compute(v) {
    const t = String(v.values ?? '').trim();
    if (!t) throw new Error('Fill in every field to see the result.');
    const x = t.split(/\r?\n|,/).map((s, i) => { s = s.trim(); if (s === '') throw new Error(`Values item ${i + 1} is blank.`);
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) throw new Error(`Values item ${i + 1} must be a number.`); const n = Number(s);
      if (Math.abs(n) > 1e12) throw new Error('Values must be between -1,000,000,000,000 and 1,000,000,000,000'); return n; });
    if (x.length > 10000) throw new Error('Provide between 1 and 10,000 values');
    const n = x.length, q = y => String(Math.round(y * 1e10) / 1e10 + 0), sum = x.reduce((a, b) => a + b, 0), mean = sum / n;
    const s = [...x].sort((a, b) => a - b), med = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
    const f = new Map(); x.forEach(y => f.set(y, (f.get(y) || 0) + 1)); const top = Math.max(...f.values());
    const modes = top === 1 ? [] : [...f].filter(([, c]) => c === top).map(([y]) => y).sort((a, b) => a - b);
    const pop = v.kind === 'Whole population', ss = x.reduce((a, y) => a + (y - mean) ** 2, 0);
    const variance = pop ? ss / n : n < 2 ? null : ss / (n - 1);
    return { kind: "kv", items: [["Count", String(n)], ["Sum", q(sum)], ["Mean", q(mean)], ["Median", q(med)],
      ["Mode", modes.length ? modes.slice(0, 20).map(q).join(', ') + (modes.length > 20 ? ' (first 20 shown)' : '') : 'No mode'],
      ["Minimum", q(s[0])], ["Maximum", q(s[n - 1])], ["Range", q(s[n - 1] - s[0])],
      ["Variance", variance === null ? 'Not available (Sample variance needs at least two values)' : q(variance)],
      ["Standard deviation", variance === null ? 'Not available' : q(Math.sqrt(variance))]], copy: true, download: true };
  },
  result: { kind: "kv", items: [["Count", "8"], ["Sum", "40"], ["Mean", "5"], ["Median", "4.5"], ["Mode", "4"], ["Minimum", "2"], ["Maximum", "9"], ["Range", "7"], ["Variance", "4.5714285714"], ["Standard deviation", "2.1380899353"]], copy: true, download: true },
  errors: ["Values item 3 must be a number.", "Provide between 1 and 10,000 values", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});

SPEC({
  id: "geometry",
  src: "index.html:3071 (calc-form-geometry), officekit-slice-calculators.js:32 GEOMETRY_SHAPES, 472, routes/calculators.py:634, engine_calculators_extra.py:309 _geometry_measures",
  lede: "Area, perimeter, volume or surface area for common shapes, with every dimension in one unit.",
  layout: "calc",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "shape", label: "Shape", type: "select", options: ["Circle", "Rectangle", "Triangle", "Sphere", "Cylinder", "Cone", "Cuboid"], default: "Circle" },
    { id: "unit", label: "Unit", type: "select", options: ["mm", "cm", "m", "km", "in", "ft", "yd", "mi"], default: "m" },
    // The page has three generic inputs that are relabelled (and hidden) per shape; values carry over when the shape changes.
    { id: "d1", label: "Dimension 1", type: "number", default: 2, min: 0, max: 1000000,
      labelBy: { field: "shape", map: { Circle: "Radius", Rectangle: "Width", Triangle: "Side a", Sphere: "Radius", Cylinder: "Radius", Cone: "Radius", Cuboid: "Length" } } },
    { id: "d2", label: "Dimension 2", type: "number", default: 3, min: 0, max: 1000000, showIf: { field: "shape", is: ["Rectangle", "Triangle", "Cylinder", "Cone", "Cuboid"] },
      labelBy: { field: "shape", map: { Rectangle: "Height", Triangle: "Side b", Cylinder: "Height", Cone: "Height", Cuboid: "Width" } } },
    { id: "d3", label: "Dimension 3", type: "number", default: 3, min: 0, max: 1000000, showIf: { field: "shape", is: ["Triangle", "Cuboid"] },
      labelBy: { field: "shape", map: { Triangle: "Side c", Cuboid: "Height" } } }
  ],
  action: null, hiddenAction: "Calculate geometry",
  live: true,
  compute(v) {
    const shape = (v.shape || 'Circle').toLowerCase(), unit = v.unit || 'm', count = { circle: 1, sphere: 1, rectangle: 2, cylinder: 2, cone: 2, triangle: 3, cuboid: 3 }[shape];
    const d = [v.d1, v.d2, v.d3].slice(0, count).map(x => { if (x === '' || x == null) throw new Error('Fill in every field to see the result.'); const n = Number(x); if (!Number.isFinite(n)) throw new Error('Dimension must be a number.');
      if (n <= 0 || n > 1e6) throw new Error('Dimensions must be greater than 0 and no more than 1,000,000'); return n; });
    const PI = Math.PI, [p, q, r] = d; let m;
    if (shape === 'circle') m = [['area', PI * p * p, 2, 'pi * r^2'], ['circumference', 2 * PI * p, 1, '2 * pi * r']];
    else if (shape === 'rectangle') m = [['area', p * q, 2, 'width * height'], ['perimeter', 2 * (p + q), 1, '2 * (width + height)']];
    else if (shape === 'triangle') { if (!(p + q > r && q + r > p && p + r > q)) throw new Error('Each side must be shorter than the sum of the other two');
      const s = (p + q + r) / 2; m = [['area', Math.sqrt(s * (s - p) * (s - q) * (s - r)), 2, 'sqrt(s(s-a)(s-b)(s-c)), s = (a + b + c) / 2'], ['perimeter', p + q + r, 1, 'a + b + c']]; }
    else if (shape === 'sphere') m = [['surface_area', 4 * PI * p * p, 2, '4 * pi * r^2'], ['volume', 4 / 3 * PI * p ** 3, 3, '4/3 * pi * r^3']];
    else if (shape === 'cylinder') m = [['volume', PI * p * p * q, 3, 'pi * r^2 * height'], ['surface_area', 2 * PI * p * (p + q), 2, '2 * pi * r * (r + height)']];
    else if (shape === 'cone') { const sl = Math.sqrt(p * p + q * q); m = [['slant_height', sl, 1, 'sqrt(r^2 + height^2)'], ['volume', PI * p * p * q / 3, 3, 'pi * r^2 * height / 3'], ['lateral_area', PI * p * sl, 2, 'pi * r * slant_height'], ['total_surface_area', PI * p * (p + sl), 2, 'pi * r * (r + slant_height)']]; }
    else m = [['volume', p * q * r, 3, 'length * width * height'], ['surface_area', 2 * (p * q + p * r + q * r), 2, '2 * (length*width + length*height + width*height)']];
    return { kind: "kv", items: m.map(([name, val, pw, f]) => [name, `${Math.round(val * 1e6) / 1e6} ${unit}${pw > 1 ? `^${pw}` : ''} (${f})`]), copy: true, download: true };
  },
  result: { kind: "kv", items: [["area", "12.566371 m^2 (pi * r^2)"], ["circumference", "12.566371 m (2 * pi * r)"]], copy: true, download: true },
  errors: ["Each side must be shorter than the sum of the other two", "Dimensions must be greater than 0 and no more than 1,000,000", "Fill in every field to see the result.", "This calculation could not be completed."],
  custom: null
});
