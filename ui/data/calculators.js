// The calculators and the Unit converter (Phase D1) as 1.0.190 ran them: the request each form sent, the client
// checks and their messages, the answer checks, and the answer drawn in the prototype's result shape with 1.0.190's
// formatting. Sources: legacy/index.html (runEmiCalc, runCompoundCalc, runVatCalc, runFreelanceCalc,
// runFinancialUtility + officekitCalculateFinancialUtility, runScientificCalculator, runUnitCalculator) and
// assets/officekit-slice-calculators.js (the 13 newer calculators). Values arrive as the prototype's field values.
(function (window) {
  'use strict';
  const HINT = 'Fill in every field to see the result.';
  const OPERATION = 'Your inputs are kept. Check that OfficeKit is running and try again.';
  const CHECK_INPUTS = 'This calculation could not be completed. Check the inputs and try again.';
  const INVALID_RESULT = 'OfficeKit returned an invalid calculator result.';
  const EXPRESSION = 'Check the expression syntax, for example: sqrt(256) * 4 + 1.';
  const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
  const CLOCK_PATTERN = /^\d{2}:\d{2}$/;
  const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

  const fail = message => new Error(message);
  const text = value => String(value ?? '').trim();
  const blank = value => text(value) === '';
  // The live hint (slice requiredFieldEmpty): any shown, required field left empty.
  const need = (...values) => { if (values.some(blank)) throw fail(HINT); };
  // An <input type=number>'s valueAsNumber / parseFloat, as the old forms read them.
  const num = value => (blank(value) ? NaN : Number(value));
  const exactKeys = (value, keys) => Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(','));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const usd = value => window.OfficeKitResults.usd(value);
  const n2 = value => value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const loc = value => value.toLocaleString();
  const fmt4 = value => new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 }).format(value);

  /* ── the 1.0.190 page's calculators (legacy/index.html) ── */
  function checkLoan(data, inputs) {
    const resultKeys = ['monthly_emi', 'total_interest', 'total_payment', 'tenure_months', 'preview_schedule', 'schedule', 'assumptions'];
    const rowKeys = ['month', 'payment', 'principal_paid', 'interest_paid', 'remaining_balance'];
    const assumptionKeys = ['rate_basis', 'payment_frequency', 'currency_precision', 'fees_and_extra_payments', 'final_payment'];
    const cents = value => Math.round(value * 100);
    const nearCents = (left, right) => Math.abs(cents(left) - cents(right)) === 0;
    const centExact = value => finite(value) && Number.isSafeInteger(cents(value)) && Math.abs(value * 100 - cents(value)) < 0.0001;
    const wholeMonths = Math.round(inputs.tenure_years * 12);
    if (!exactKeys(data, resultKeys) || !exactKeys(data.assumptions, assumptionKeys) ||
      !['principal', 'annual_interest_rate', 'tenure_years'].every(key => finite(inputs[key])) ||
      inputs.principal < 0 || inputs.principal > 1e12 || inputs.annual_interest_rate < 0 || inputs.annual_interest_rate > 1000 ||
      !Number.isSafeInteger(cents(inputs.principal)) || inputs.tenure_years < 1 / 12 || inputs.tenure_years > 100 || !Number.isSafeInteger(wholeMonths) ||
      Math.abs(inputs.tenure_years * 12 - wholeMonths) > 1e-9 || data.tenure_months !== wholeMonths ||
      !centExact(data.monthly_emi) || data.monthly_emi < 0 || !centExact(data.total_interest) || data.total_interest < 0 ||
      !centExact(data.total_payment) || data.total_payment < 0 || !Array.isArray(data.schedule) || data.schedule.length !== wholeMonths ||
      !Array.isArray(data.preview_schedule) || data.preview_schedule.length !== Math.min(12, wholeMonths) ||
      data.assumptions.rate_basis !== 'nominal_annual' || data.assumptions.payment_frequency !== 'monthly' ||
      data.assumptions.currency_precision !== '0.01' || data.assumptions.fees_and_extra_payments !== 'excluded' ||
      data.assumptions.final_payment !== 'adjusted_to_zero_balance') {
      throw fail('OfficeKit returned an invalid loan schedule or assumptions.');
    }
    let balanceCents = cents(inputs.principal), totalInterestCents = 0, totalPaymentCents = 0, totalPrincipalCents = 0;
    data.schedule.forEach((row, index) => {
      if (!exactKeys(row, rowKeys) || row.month !== index + 1 ||
        !['payment', 'principal_paid', 'interest_paid', 'remaining_balance'].every(key => centExact(row[key]) && row[key] >= 0) ||
        !nearCents(row.payment, row.principal_paid + row.interest_paid) ||
        !nearCents(row.remaining_balance, (balanceCents - cents(row.principal_paid)) / 100)) {
        throw fail('OfficeKit returned an invalid or inconsistent loan schedule.');
      }
      if (cents(row.interest_paid) !== Math.floor(balanceCents * inputs.annual_interest_rate / 1200 + 0.500000001)) {
        throw fail('OfficeKit returned an inconsistent loan interest schedule.');
      }
      balanceCents -= cents(row.principal_paid);
      totalPrincipalCents += cents(row.principal_paid);
      totalInterestCents += cents(row.interest_paid);
      totalPaymentCents += cents(row.payment);
    });
    if (balanceCents !== 0 || totalPrincipalCents !== cents(inputs.principal) ||
      totalInterestCents !== cents(data.total_interest) || totalPaymentCents !== cents(data.total_payment) ||
      !nearCents(data.total_payment, data.total_interest + cents(inputs.principal) / 100)) {
      throw fail('OfficeKit returned loan totals that do not reconcile with the schedule.');
    }
    data.preview_schedule.forEach((row, index) => {
      if (!exactKeys(row, rowKeys) || !rowKeys.every(key => Object.is(row[key], data.schedule[index][key]))) {
        throw fail('OfficeKit returned a loan preview that does not match the full schedule.');
      }
    });
  }

  function checkVat(data, inputs) {
    const keys = ['net_amount', 'tax_amount', 'gross_amount', 'tax_rate_percent', 'is_inclusive', 'assumptions'];
    if (!exactKeys(data, keys) ||
      !['net_amount', 'tax_amount', 'gross_amount', 'tax_rate_percent'].every(key => Number.isFinite(data[key]) && data[key] >= 0) ||
      data.tax_rate_percent > 1000 || data.tax_rate_percent !== inputs.tax_rate_percent || data.is_inclusive !== inputs.is_inclusive ||
      !exactKeys(data.assumptions, ['rate_source', 'jurisdiction', 'currency_precision', 'rounding']) ||
      data.assumptions.rate_source !== 'user_supplied' || data.assumptions.jurisdiction !== 'not_specified' ||
      data.assumptions.currency_precision !== '0.01' || data.assumptions.rounding !== 'half_up') {
      throw fail('OfficeKit returned an invalid tax calculation result.');
    }
    const cents = value => Math.round(value * 100);
    if (cents(data.net_amount) + cents(data.tax_amount) !== cents(data.gross_amount) ||
      cents(inputs.amount) !== cents(inputs.is_inclusive ? data.gross_amount : data.net_amount)) {
      throw fail('OfficeKit returned an inconsistent tax calculation result.');
    }
  }

  function checkFreelance(data, inputs) {
    const validInputs = finite(inputs.target_annual_take_home) && inputs.target_annual_take_home >= 0 && inputs.target_annual_take_home <= 1e12 &&
      finite(inputs.billable_hours_per_week) && inputs.billable_hours_per_week > 0 && inputs.billable_hours_per_week <= 168 &&
      finite(inputs.vacation_weeks) && inputs.vacation_weeks >= 0 && inputs.vacation_weeks < 52 &&
      finite(inputs.business_expenses_annual) && inputs.business_expenses_annual >= 0 && inputs.business_expenses_annual <= 1e12 &&
      finite(inputs.tax_rate_percent) && inputs.tax_rate_percent >= 0 && inputs.tax_rate_percent < 100;
    if (!validInputs) throw fail('Enter valid freelance-rate inputs within the supported ranges.');
    const assumptions = { tax_treatment: 'gross_up_target_then_add_expenses', working_days_per_week: 5, jurisdiction: 'not_specified' };
    const expectedGross = inputs.target_annual_take_home / (1 - inputs.tax_rate_percent / 100) + inputs.business_expenses_annual;
    const expectedHours = (52 - inputs.vacation_weeks) * inputs.billable_hours_per_week;
    const expectedHourly = expectedGross / expectedHours;
    const close = (actual, expected, tolerance) => finite(actual) && actual >= 0 && Math.abs(actual - expected) <= tolerance;
    if (!exactKeys(data, ['recommended_hourly_rate', 'recommended_day_rate', 'gross_annual_revenue_needed', 'total_annual_billable_hours', 'assumptions']) ||
      !exactKeys(data.assumptions, Object.keys(assumptions)) || Object.keys(assumptions).some(key => data.assumptions[key] !== assumptions[key]) ||
      !close(data.gross_annual_revenue_needed, expectedGross, 0.011) || !close(data.total_annual_billable_hours, expectedHours, 0.051) ||
      !close(data.recommended_hourly_rate, expectedHourly, 0.011) || !close(data.recommended_day_rate, expectedHourly * (inputs.billable_hours_per_week / 5), 0.011)) {
      throw fail('OfficeKit received an inconsistent freelance-rate calculation.');
    }
  }

  function checkCompound(d) {
    const validHistory = Array.isArray(d.growth_history) && d.growth_history.length <= 101 && d.growth_history.every(item =>
      item && typeof item === 'object' && Number.isFinite(item.year) && Number.isFinite(item.total_balance) &&
      Number.isFinite(item.total_invested) && Number.isFinite(item.total_interest));
    if (!Number.isFinite(d.future_value) || !Number.isFinite(d.total_invested) || !Number.isFinite(d.total_interest_earned) || !validHistory ||
      d.assumptions?.rate_basis !== 'nominal_annual' || d.assumptions?.monthly_accrual !== 'equivalent_effective_monthly_rate' ||
      d.assumptions?.contribution_timing !== 'end_of_month' || d.assumptions?.fractional_month !== 'interest_only') {
      throw fail('OfficeKit returned an incomplete compound-growth result.');
    }
  }

  // officekitCalculateFinancialUtility: its client checks before the request and its answer checks after.
  const UTILITY = {
    margin_markup: { path: '/api/calculator/margin-markup', keys: ['cost', 'revenue'], limits: { cost: [0, 1e12], revenue: [0, 1e12] }, title: 'Margin and markup calculation' },
    break_even: { path: '/api/calculator/break-even', keys: ['fixed_costs', 'price_per_unit', 'cost_per_unit'], limits: { fixed_costs: [0, 1e12], price_per_unit: [0, 1e12], cost_per_unit: [0, 1e12] }, title: 'Break-even calculation' },
    simple_interest: { path: '/api/calculator/simple-interest', keys: ['principal', 'annual_rate_percent', 'time_value', 'time_unit'], title: 'Simple-interest calculation' },
    depreciation: { path: '/api/calculator/depreciation', keys: ['asset_cost', 'salvage_value', 'useful_life_years'], limits: { asset_cost: [0, 1e12], salvage_value: [0, 1e12], useful_life_years: [1, 100] }, title: 'Straight-line depreciation schedule' },
    percent_of: { path: '/api/calculator/percent-of', keys: ['percent', 'value'], limits: { percent: [0, 1e6], value: [0, 1e12] }, title: 'Percentage of a value' },
    percentage_change: { path: '/api/calculator/percentage-change', keys: ['original_value', 'new_value'], limits: { original_value: [0, 1e12], new_value: [0, 1e12] }, title: 'Percentage change' },
    discount: { path: '/api/calculator/discount', keys: ['price', 'discount_percent'], limits: { price: [0, 1e12], discount_percent: [0, 100] }, title: 'Discount calculation' },
  };
  function utilityRequest(toolId, inputs) {
    const spec = UTILITY[toolId];
    const limits = toolId === 'simple_interest'
      ? { principal: [0, 1e12], annual_rate_percent: [0, 1000], time_value: [Number.MIN_VALUE, inputs.time_unit === 'years' ? 100 : 1200] } : spec.limits;
    if (toolId === 'percentage_change' && inputs.original_value === 0) throw fail('Original value must be greater than zero for percentage change.');
    for (const [key, [minimum, maximum]] of Object.entries(limits)) {
      const value = inputs[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum ||
        (key === 'useful_life_years' && !Number.isSafeInteger(value))) {
        throw fail(`Enter a valid ${key.replace(/_/g, ' ')} within the supported range.`);
      }
    }
    if (toolId === 'simple_interest' && !['years', 'months'].includes(inputs.time_unit)) throw fail('Choose years or months for the duration.');
    if (toolId === 'break_even' && inputs.price_per_unit <= inputs.cost_per_unit) throw fail('Price per unit must be greater than variable cost per unit.');
    if (toolId === 'depreciation' && inputs.salvage_value > inputs.asset_cost) throw fail('Salvage value cannot exceed asset cost.');
    return { path: spec.path, body: inputs };
  }
  function utilityCheck(toolId, data, inputs) {
    const near = (left, right, tolerance = 0.011) => finite(left) && finite(right) && Math.abs(left - right) <= tolerance;
    const roundHalfUpToTwo = value => Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON * Math.max(1, Math.abs(value))) * 100) / 100;
    if (['percent_of', 'percentage_change', 'discount'].includes(toolId)) {
      const assumptionsValid = exactKeys(data.assumptions, ['rounding', 'precision', 'currency', 'taxes']) && data.assumptions.rounding === 'half_up' &&
        data.assumptions.precision === '0.01' && data.assumptions.currency === 'not_inferred' && data.assumptions.taxes === 'excluded';
      let valid;
      if (toolId === 'percent_of') {
        valid = exactKeys(data, ['percent', 'value', 'result', 'assumptions']) && data.percent === inputs.percent && data.value === inputs.value &&
          finite(data.result) && data.result >= 0 && near(data.result, roundHalfUpToTwo(inputs.percent * inputs.value / 100)) && assumptionsValid;
      } else if (toolId === 'percentage_change') {
        const difference = inputs.new_value - inputs.original_value;
        const direction = difference > 0 ? 'increase' : difference < 0 ? 'decrease' : 'no_change';
        valid = exactKeys(data, ['original_value', 'new_value', 'change_value', 'change_percent', 'direction', 'assumptions']) &&
          data.original_value === inputs.original_value && data.new_value === inputs.new_value && finite(data.change_value) && finite(data.change_percent) &&
          near(data.change_value, roundHalfUpToTwo(difference)) && near(data.change_percent, roundHalfUpToTwo(difference * 100 / inputs.original_value)) && data.direction === direction && assumptionsValid;
      } else {
        const savings = roundHalfUpToTwo(inputs.price * inputs.discount_percent / 100);
        valid = exactKeys(data, ['price', 'discount_percent', 'savings', 'discounted_price', 'assumptions']) &&
          data.price === inputs.price && data.discount_percent === inputs.discount_percent && finite(data.savings) && finite(data.discounted_price) &&
          near(data.savings, savings) && near(data.discounted_price, roundHalfUpToTwo(inputs.price - savings)) && assumptionsValid;
      }
      if (!valid) throw fail('OfficeKit returned an inconsistent percentage result.');
    } else if (toolId === 'margin_markup') {
      if (!exactKeys(data, ['profit', 'gross_margin_percent', 'markup_percent', 'cost', 'revenue', 'assumptions']) ||
        !near(data.cost, inputs.cost, 0) || !near(data.revenue, inputs.revenue, 0) || !finite(data.profit) ||
        ![data.gross_margin_percent, data.markup_percent].every(value => value === null || finite(value)) ||
        !exactKeys(data.assumptions, ['margin_denominator', 'markup_denominator']) ||
        data.assumptions.margin_denominator !== 'revenue' || data.assumptions.markup_denominator !== 'cost' ||
        !near(data.profit, roundHalfUpToTwo(inputs.revenue - inputs.cost)) ||
        (inputs.revenue === 0 ? data.gross_margin_percent !== null : !near(data.gross_margin_percent, roundHalfUpToTwo(((inputs.revenue - inputs.cost) / inputs.revenue) * 100), 0.02)) ||
        (inputs.cost === 0 ? data.markup_percent !== null : !near(data.markup_percent, roundHalfUpToTwo(((inputs.revenue - inputs.cost) / inputs.cost) * 100), 0.02))) {
        throw fail('OfficeKit returned an inconsistent margin or markup result.');
      }
    } else if (toolId === 'break_even') {
      if (!exactKeys(data, ['break_even_units', 'break_even_revenue', 'contribution_margin']) ||
        !Number.isSafeInteger(data.break_even_units) || data.break_even_units < 0 || !finite(data.break_even_revenue) ||
        data.break_even_revenue < 0 || !finite(data.contribution_margin) || data.contribution_margin <= 0 ||
        inputs.price_per_unit <= inputs.cost_per_unit || !near(data.contribution_margin, inputs.price_per_unit - inputs.cost_per_unit, 0.000001) ||
        !near(data.break_even_revenue, Math.round(data.break_even_units * inputs.price_per_unit * 100) / 100) ||
        data.break_even_units * data.contribution_margin + 0.011 < inputs.fixed_costs ||
        (data.break_even_units > 0 && (data.break_even_units - 1) * data.contribution_margin >= inputs.fixed_costs + 0.011)) {
        throw fail('OfficeKit returned an inconsistent break-even result.');
      }
    } else if (toolId === 'simple_interest') {
      if (!exactKeys(data, ['principal', 'annual_rate_percent', 'time_value', 'time_unit', 'time_in_years', 'interest_amount', 'total_amount', 'assumptions']) ||
        !near(data.principal, inputs.principal, 0) || !near(data.annual_rate_percent, inputs.annual_rate_percent, 0) ||
        !near(data.time_value, inputs.time_value, 0) || data.time_unit !== inputs.time_unit || !finite(data.time_in_years) ||
        !finite(data.interest_amount) || !finite(data.total_amount) || data.interest_amount < 0 || data.total_amount < 0 ||
        !near(data.time_in_years, inputs.time_unit === 'years' ? inputs.time_value : inputs.time_value / 12, 0.000001) ||
        !near(data.interest_amount, Math.round(inputs.principal * inputs.annual_rate_percent * data.time_in_years) / 100) ||
        !near(data.total_amount, Math.round((data.principal + data.interest_amount) * 100) / 100) ||
        !exactKeys(data.assumptions, ['method', 'rate_basis', 'currency_precision', 'rounding', 'compounding']) ||
        data.assumptions.method !== 'simple_interest' || data.assumptions.rate_basis !== 'nominal_annual' ||
        data.assumptions.currency_precision !== '0.01' || data.assumptions.rounding !== 'half_up' || data.assumptions.compounding !== 'none') {
        throw fail('OfficeKit returned an inconsistent simple-interest result.');
      }
    } else {
      const scheduleValid = Array.isArray(data.schedule) && data.schedule.length === inputs.useful_life_years &&
        data.schedule.every((row, index) => exactKeys(row, ['year', 'depreciation', 'book_value']) && row.year === index + 1 && finite(row.depreciation) && row.depreciation >= 0 && finite(row.book_value) && row.book_value >= 0) &&
        near(data.schedule.reduce((sum, row) => sum + row.depreciation, 0), data.total_depreciable) &&
        near(data.schedule.at(-1)?.book_value, inputs.salvage_value) &&
        data.schedule.every((row, index, rows) => index === 0 ? near(row.book_value, inputs.asset_cost - row.depreciation) : near(row.book_value, rows[index - 1].book_value - row.depreciation));
      if (!exactKeys(data, ['annual_depreciation', 'total_depreciable', 'schedule', 'assumptions']) ||
        !finite(data.annual_depreciation) || data.annual_depreciation < 0 || !finite(data.total_depreciable) ||
        data.total_depreciable < 0 || !near(data.total_depreciable, inputs.asset_cost - inputs.salvage_value) ||
        !scheduleValid || !exactKeys(data.assumptions, ['method', 'currency_precision', 'rounding', 'final_period']) ||
        data.assumptions.method !== 'straight_line' || data.assumptions.currency_precision !== '0.01' ||
        data.assumptions.rounding !== 'half_up' || data.assumptions.final_period !== 'adjusted_to_salvage_value') {
        throw fail('OfficeKit returned an inconsistent depreciation schedule.');
      }
    }
  }

  const kv = (items, extra = {}) => ({ kind: 'kv', items, copy: true, ...extra });
  const FREQ = { Annually: 1, Semiannually: 2, Quarterly: 4, Monthly: 12, Daily: 365 };
  const PERCENT_MODE = { 'Percent of a value': 'percent_of', 'Percentage change': 'percentage_change', 'Discount and sale price': 'discount' };

  const LEGACY = {
    loan_emi: {
      toolId: 'calculator.loan-emi', title: 'Loan EMI calculation',
      request(v) {
        need(v.principal, v.rate, v.years);
        return { path: '/api/calculator/loan-emi', body: { principal: num(v.principal), annual_interest_rate: num(v.rate), tenure_years: num(v.years) } };
      },
      check: checkLoan,
      view(d) {
        const n = d.schedule.length;
        return kv([['Monthly EMI', usd(d.monthly_emi)], ['Total interest', usd(d.total_interest)], ['Total payment', usd(d.total_payment)]], {
          table: { caption: `Monthly repayment schedule · ${n} payments`, columns: ['Month', 'Payment', 'Principal', 'Interest', 'Remaining balance'],
            rows: d.schedule.map(row => [String(row.month), usd(row.payment), usd(row.principal_paid), usd(row.interest_paid), usd(row.remaining_balance)]) },
          note: `Fees and extra payments are not included. The last payment may differ by a few cents. Saving keeps all ${n} months.`,
          download: true,
        });
      },
    },
    compound_interest: {
      toolId: 'calculator.compound-interest', title: 'Compound interest calculation', answerOnly: true,
      request(v) {
        need(v.principal, v.rate, v.years, v.monthly);
        const body = { principal: num(v.principal), annual_rate: num(v.rate), years: num(v.years), monthly_contribution: num(v.monthly), compound_freq: FREQ[v.freq] || 12 };
        if (body.annual_rate <= -100) throw fail('Rate must be greater than −100%.');
        return { path: '/api/calculator/compound-interest', body };
      },
      check: checkCompound,
      view(d, inputs, v) {
        const label = FREQ[v.freq] ? v.freq : 'Monthly';
        const elapsed = inputs.years * 12, fractional = elapsed - Math.floor(elapsed + 1e-10);
        const note = [`${label} (${inputs.compound_freq === 1 ? 'once a year' : `${inputs.compound_freq} times per year`})`, 'yearly rate', 
          inputs.monthly_contribution > 0 ? 'deposits at the end of each month' : 'no monthly deposits',
          fractional > 1e-8 ? `final ${fmt4(fractional)} month earns interest only` : ''].filter(Boolean).join(' · ');
        return kv([['Future balance', usd(d.future_value)], ['Total invested', usd(d.total_invested)], ['Total interest', usd(d.total_interest_earned)]], {
          formula: `${usd(d.total_invested)} invested + ${usd(d.total_interest_earned)} interest`,
          table: { caption: 'Year by year', columns: ['Period', 'Invested', 'Interest', 'Balance'],
            rows: d.growth_history.map(item => [item.year % 1 === 0 ? `Year ${item.year}` : `Final · ${fmt4(item.year)} years`, usd(item.total_invested), usd(item.total_interest), usd(item.total_balance)]) },
          note,
        });
      },
    },
    vat_salestax: {
      toolId: 'calculator.vat-sales-tax', title: 'VAT and sales tax calculation', answerOnly: true,
      request(v) {
        need(v.amount, v.rate);
        const body = { amount: num(v.amount), tax_rate_percent: num(v.rate), is_inclusive: v.inclusive === true };
        if (!Number.isFinite(body.amount) || body.amount < 0 || body.amount > 1e12) throw fail('Enter an amount from 0 to 1,000,000,000,000.');
        if (!Number.isFinite(body.tax_rate_percent) || body.tax_rate_percent < 0 || body.tax_rate_percent > 1000) throw fail('Enter a rate from 0% to 1,000%.');
        return { path: '/api/calculator/vat-sales-tax', body };
      },
      check: checkVat,
      view: d => kv([[`Tax (${d.tax_rate_percent}%)`, n2(d.tax_amount)], ['Net amount', n2(d.net_amount)], ['Gross amount', n2(d.gross_amount)]], {
        formula: `${n2(d.net_amount)} × ${d.tax_rate_percent}%`,
        note: 'Uses the rate you entered and rounds to the nearest cent. Check your local tax rules.',
      }),
    },
    freelance_rate: {
      toolId: 'calculator.freelance-rate', title: 'Freelance hourly rate calculation', answerOnly: true,
      request(v) {
        need(v.target, v.hours, v.vacation, v.tax, v.expenses);
        const body = { target_annual_take_home: num(v.target), billable_hours_per_week: num(v.hours), vacation_weeks: num(v.vacation), business_expenses_annual: num(v.expenses), tax_rate_percent: num(v.tax) };
        if (!Number.isFinite(body.billable_hours_per_week) || body.billable_hours_per_week < 1) throw fail('Enter at least 1 billable hour per week.');
        return { path: '/api/calculator/freelance-rate', body };
      },
      check: checkFreelance,
      view: (d, inputs) => kv([['Recommended hourly rate', `${usd(d.recommended_hourly_rate)} / hr`], ['Recommended day rate', `${usd(d.recommended_day_rate)} / day`], ['Gross annual revenue needed', usd(d.gross_annual_revenue_needed)]], {
        formula: `${usd(d.gross_annual_revenue_needed)} a year ÷ ${d.total_annual_billable_hours} billable hours`,
        note: `Works back from your take-home pay and tax estimate, then adds ${usd(inputs.business_expenses_annual)} a year of expenses. Counts ${52 - inputs.vacation_weeks} working weeks and 5 days a week. Local taxes, benefits and fees are not included.`,
      }),
    },
    margin_markup: {
      toolId: 'margin_markup', answerOnly: true,
      request(v) { need(v.cost, v.revenue); return utilityRequest('margin_markup', { cost: num(v.cost), revenue: num(v.revenue) }); },
      view(d, inputs) {
        const show = value => value === null ? 'Undefined (zero denominator)' : `${n2(value)}%`;
        return kv([['Profit', n2(d.profit)], ['Gross margin (profit ÷ revenue)', show(d.gross_margin_percent)], ['Markup (profit ÷ cost)', show(d.markup_percent)]], {
          formula: `${loc(inputs.revenue)} − ${loc(inputs.cost)} (revenue − cost)`,
          note: 'If you sell for less than it costs, the profit is negative. Taxes and fees are not included.',
        });
      },
    },
    break_even: {
      toolId: 'break_even', answerOnly: true,
      request(v) {
        need(v.fixed, v.price, v.cost);
        const inputs = { fixed_costs: num(v.fixed), price_per_unit: num(v.price), cost_per_unit: num(v.cost) };
        for (const [key, label] of [['fixed_costs', 'fixed costs'], ['price_per_unit', 'price per unit'], ['cost_per_unit', 'variable cost per unit']]) {
          const value = inputs[key];
          if (!Number.isFinite(value) || value < 0 || value > 1e12) throw fail(`Enter ${label} from 0 to 1,000,000,000,000.`);
        }
        if (inputs.price_per_unit <= inputs.cost_per_unit) throw fail('Enter a price per unit greater than the variable cost per unit.');
        return utilityRequest('break_even', inputs);
      },
      view: (d, inputs) => kv([['Whole units required', loc(d.break_even_units)], ['Contribution per unit', n2(d.contribution_margin)], ['Revenue required', n2(d.break_even_revenue)]], {
        formula: `${loc(inputs.fixed_costs)} ÷ (${loc(inputs.price_per_unit)} − ${loc(inputs.cost_per_unit)}), rounded up`,
        note: 'The price must be higher than the cost of each unit. Tax, fees and discounts are not included.',
      }),
    },
    simple_interest: {
      toolId: 'simple_interest', answerOnly: true,
      request(v) {
        need(v.principal, v.rate, v.time);
        const inputs = { principal: num(v.principal), annual_rate_percent: num(v.rate), time_value: num(v.time), time_unit: String(v.unit || 'Years').toLowerCase() };
        if (!Number.isFinite(inputs.principal) || inputs.principal < 0 || inputs.principal > 1e12) throw fail('Enter a principal within the supported range (0 to 1,000,000,000,000).');
        return utilityRequest('simple_interest', inputs);
      },
      view: (d, inputs) => kv([['Simple interest', n2(d.interest_amount)], ['Total amount', n2(d.total_amount)]], {
        formula: `${loc(inputs.principal)} × ${loc(inputs.annual_rate_percent)}% × ${loc(inputs.time_value)} ${inputs.time_unit}`,
        note: `Duration in years: ${d.time_in_years.toLocaleString(undefined, { maximumFractionDigits: 4 })}. Interest is not added to the balance. Fees and tax are not included.`,
      }),
    },
    depreciation: {
      toolId: 'depreciation', answerOnly: true,
      request(v) {
        need(v.cost, v.salvage, v.life);
        const inputs = { asset_cost: num(v.cost), salvage_value: num(v.salvage), useful_life_years: num(v.life) };
        if (inputs.salvage_value > inputs.asset_cost) throw fail(`Salvage value must be less than or equal to asset cost (${loc(inputs.asset_cost)}).`);
        return utilityRequest('depreciation', inputs);
      },
      view: (d, inputs) => kv([['Annual depreciation', n2(d.annual_depreciation)], ['Total depreciable', n2(d.total_depreciable)], ['Final book value', n2(d.schedule.at(-1).book_value)]], {
        formula: `(${loc(inputs.asset_cost)} − ${loc(inputs.salvage_value)}) ÷ ${inputs.useful_life_years} years`,
        table: { caption: 'Annual schedule · amounts in the entered currency', columns: ['Year', 'Depreciation', 'Book value'], rows: d.schedule.map(row => [String(row.year), n2(row.depreciation), n2(row.book_value)]) },
        note: 'The same amount is lost every year. Tax rules may use another method.',
      }),
    },
    everyday_percentages: {
      toolId: 'everyday_percentages', answerOnly: true,
      request(v) {
        const operation = PERCENT_MODE[v.mode] || 'percent_of';
        let inputs;
        if (operation === 'percent_of') { need(v.percent, v.value); inputs = { percent: num(v.percent), value: num(v.value) }; }
        else if (operation === 'percentage_change') {
          need(v.original, v.newValue);
          inputs = { original_value: num(v.original), new_value: num(v.newValue) };
          if (inputs.original_value === 0) throw fail('Enter an original value greater than zero to calculate percentage change.');
        } else { need(v.price, v.discount); inputs = { price: num(v.price), discount_percent: num(v.discount) }; }
        return { ...utilityRequest(operation, inputs), operation };
      },
      title: request => UTILITY[request.operation].title,
      inputs: request => ({ ...request.body, operation: request.operation }),
      view(d, inputs, _v, request) {
        const short = n => String(Number(n.toFixed(2))); // 36, not 36.00
        if (request.operation === 'percent_of') return kv([[`${inputs.percent}% of ${inputs.value}`, short(d.result)]], {
          formula: `${loc(inputs.value)} × ${loc(inputs.percent)}%`,
          note: Math.abs(inputs.value * inputs.percent / 100 - Number(short(d.result))) > 1e-9 * Math.max(1, d.result) ? 'Rounded to two decimal places.' : '' });
        if (request.operation === 'percentage_change') return kv([['Percentage change', `${d.change_percent > 0 ? '+' : ''}${short(d.change_percent)}%`], ['Change', short(d.change_value)], ['Direction', d.direction.replace('_', ' ')]], {
          formula: `(${loc(inputs.new_value)} − ${loc(inputs.original_value)}) ÷ ${loc(inputs.original_value)}`,
          note: 'Compared with the original value.' });
        return kv([['Price after discount', d.discounted_price.toFixed(2)], ['Savings', d.savings.toFixed(2)]], {
          formula: `${loc(inputs.price)} − ${loc(inputs.discount_percent)}% of ${loc(inputs.price)}`,
          note: `Discount: ${inputs.discount_percent.toFixed(2)}%. Taxes are not included.` });
      },
    },
    math_eval: {
      toolId: 'math_eval', title: 'Scientific calculation',
      request(v) {
        const expression = mathText(v.expr);
        if (!expression.trim()) throw fail('Enter an expression to calculate.');
        if (expression.length > 512) throw fail('Expressions must be 512 characters or fewer.');
        return { path: '/api/math/eval', body: { expression, angle_mode: v.angle === 'Degrees' ? 'degrees' : 'radians' } };
      },
      // A 4xx names the expression; the page showed its syntax guidance, never the engine's text.
      clientError: () => EXPRESSION,
      check(d, inputs) {
        if (!exactKeys(d, ['result', 'expression', 'angle_mode']) || !finite(d.result) || d.expression !== inputs.expression || d.angle_mode !== inputs.angle_mode) {
          throw fail('OfficeKit did not return a valid scientific result. Retry the calculation.');
        }
      },
      view: d => ({ kind: 'text', text: `${d.expression} = ${String(d.result)}`, copy: true, download: true }),
    },
    units_convert: {
      noSnapshot: true,
      request(v) {
        need(v.query);
        const query = String(v.query);
        if (!query.trim() || query.length > 64) throw fail('Type a number and a unit, like 5 km or 72°F.');
        return { path: '/api/units/conversions', body: { query } };
      },
      fallback: 'This value could not be converted. Check the unit and try again.',
      check(result) {
        const ok = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
        const validRow = row => exactKeys(row, ['unit', 'label', 'symbol', 'value']) && ok(row.unit, 50) && ok(row.label, 80) && ok(row.symbol, 50) && finite(row.value);
        const categories = ['length', 'area', 'volume', 'mass', 'speed', 'time', 'energy', 'power', 'pressure', 'force', 'frequency', 'angle', 'digital_storage', 'temperature', 'typography'];
        if (!exactKeys(result, ['value', 'category', 'category_label', 'unit', 'unit_label', 'symbol', 'results']) || !finite(result.value) || !categories.includes(result.category) ||
          !ok(result.category_label, 80) || !ok(result.unit, 50) || !ok(result.unit_label, 80) || !ok(result.symbol, 50) ||
          !Array.isArray(result.results) || result.results.length < 1 || result.results.length > 64 || !result.results.every(validRow)) {
          throw fail('OfficeKit did not return a valid unit conversion. Try again.');
        }
      },
      view: d => ({
        kind: 'list', title: `✓ ${d.category_label} · ${d.unit_label}`,
        items: d.results.map(item => {
          const value = String(Number(Number(item.value).toPrecision(10)));
          return { t: `${value} ${item.symbol}`, s: item.label.toLowerCase() === item.symbol.toLowerCase() ? '' : item.label, u: item.unit };
        }),
        copy: false, rowCopy: true, download: false,
      }),
    },
  };

  /* ── the calculators slice (assets/officekit-slice-calculators.js) ── */
  function readNumber(raw, label) {
    const value = text(raw);
    if (!NUMBER_PATTERN.test(value) || !Number.isFinite(Number(value))) throw fail(`${label} must be a number.`);
    return Number(value);
  }
  function readInteger(raw, label) {
    const value = readNumber(raw, label);
    if (!Number.isInteger(value)) throw fail(`${label} must be a whole number.`);
    return value;
  }
  function readDate(raw, label) {
    const value = text(raw);
    if (!DATE_PATTERN.test(value)) throw fail(`${label} needs a calendar date.`);
    return value;
  }
  function readList(raw, label, { allowBlank = false, integer = false } = {}) {
    const trimmed = text(raw);
    if (!trimmed) throw fail(`Enter at least one value for ${label}.`);
    return trimmed.split(/\r?\n|,/).map((item, index) => {
      const token = item.trim();
      if (token === '') {
        if (allowBlank) return null;
        throw fail(`${label} item ${index + 1} is blank.`);
      }
      const value = readNumber(token, `${label} item ${index + 1}`);
      if (integer && !Number.isInteger(value)) throw fail(`${label} must be whole numbers.`);
      return value;
    });
  }
  // √2 × 20 and 6 ÷ π, as people write them, in the engine's own notation.
  const mathText = raw => String(raw ?? '').replace(/√\s*(\d+(?:\.\d+)?|π)/g, 'sqrt($1)').replace(/√/g, 'sqrt').replace(/π/g, 'pi').replace(/×/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/²/g, '^2').replace(/³/g, '^3');
  const lines = raw => text(raw).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  function readHolidays(raw) {
    return lines(raw).map(line => {
      const [year, month, day] = DATE_PATTERN.test(line) ? line.split('-').map(Number) : [];
      const parsed = Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day) ? new Date(Date.UTC(year, month - 1, day)) : null;
      const ok = parsed && line >= '1600-01-01' && line <= '2400-12-31' &&
        parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
      // The page showed the field's own message for this (preventBugReportOnValidation).
      if (!ok) throw fail('Enter real dates as YYYY-MM-DD between 1600-01-01 and 2400-12-31.');
      return line;
    });
  }
  const shiftIssue = message => String(message || 'Check the shift format.')
    .replace(/^row (\d+): /, 'Shift $1: ').replace(/: ([a-z])/, (_match, letter) => `: ${letter.toUpperCase()}`);
  function readShifts(raw) {
    const rows = lines(raw);
    if (!rows.length) throw fail('Add at least one shift, for example 2026-03-02 09:00 17:30 30.');
    return rows.map((line, index) => {
      const parts = line.split(/\s+/);
      const date = DATE_PATTERN.test(parts[0]) ? parts.shift() : null;
      if (parts.length < 2 || parts.length > 3) throw fail(shiftIssue(`Shift ${index + 1} needs a start time, an end time and optional break minutes.`));
      const [start, end, breakText = '0'] = parts;
      if (!CLOCK_PATTERN.test(start) || !CLOCK_PATTERN.test(end)) throw fail(shiftIssue(`Shift ${index + 1} times use the form HH:MM.`));
      if (!/^\d+$/.test(breakText)) throw fail(shiftIssue(`Shift ${index + 1} break must be whole minutes.`));
      return { date, start, end, break_minutes: Number(breakText) };
    });
  }
  const formatValue = value => value === null || value === undefined ? 'Not available' : String(value);
  const formatPercent = value => `${formatValue(value)}%`;
  const formatRoot = root => root.imaginary === 0 ? formatValue(root.real) : `${formatValue(root.real)} ${root.imaginary < 0 ? '-' : '+'} ${formatValue(Math.abs(root.imaginary))}i`;
  function formatMixed(mixed) {
    if (mixed.numerator === '0') return mixed.whole;
    if (mixed.whole === '0') return `${mixed.numerator}/${mixed.denominator}`;
    return `${mixed.whole} ${mixed.numerator}/${mixed.denominator}`;
  }
  const KIND_TEXT = {
    two_real: 'Two real roots', repeated_real: 'One repeated real root', complex_pair: 'Complex conjugate pair',
    linear: 'Linear (a = 0)', all_numbers: 'Every number is a solution', no_solution: 'No solution',
  };
  const WEEKEND = { 'Saturday and Sunday': [5, 6], 'Friday and Saturday': [4, 5], 'Sunday only': [6], 'No weekend days': [] };
  const GEOMETRY = {
    circle: ['radius'], rectangle: ['width', 'height'], triangle: ['a', 'b', 'c'], sphere: ['radius'],
    cylinder: ['radius', 'height'], cone: ['radius', 'height'], cuboid: ['length', 'width', 'height'],
  };
  const GEOMETRY_LABELS = {
    circle: ['Radius'], rectangle: ['Width', 'Height'], triangle: ['Side a', 'Side b', 'Side c'], sphere: ['Radius'],
    cylinder: ['Radius', 'Height'], cone: ['Radius', 'Height'], cuboid: ['Length', 'Width', 'Height'],
  };
  const SHAPE_CHECKS = {
    number: value => finite(value), number_or_null: value => value === null || finite(value), string: value => typeof value === 'string',
    boolean: value => typeof value === 'boolean', array: value => Array.isArray(value), object: value => !!value && typeof value === 'object' && !Array.isArray(value),
  };
  const shaped = shape => data => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail(INVALID_RESULT);
    for (const [key, type] of Object.entries(shape)) if (!(key in data) || !SHAPE_CHECKS[type](data[key])) throw fail(INVALID_RESULT);
  };

  const SLICE = {
    roi: {
      title: 'Return on investment', path: '/api/calculator/roi',
      read(v) {
        need(v.invested, v.returned);
        const body = { invested: readNumber(v.invested, 'Amount invested'), returned: readNumber(v.returned, 'Amount returned'), fees: blank(v.fees) ? 0 : readNumber(v.fees, 'Fees') };
        if (body.invested <= 0) throw fail('Initial investment must be greater than $0.');
        return body;
      },
      shape: { net_gain: 'number', roi_percent: 'number', total_cost: 'number' },
      view: d => kv([['Return on investment', formatPercent(d.roi_percent)], ['Net gain', formatValue(d.net_gain)], ['Total cost including fees', formatValue(d.total_cost)]],
        { note: 'This is the total, not a yearly rate. For growth per year, use Growth rate.' }),
    },
    cagr: {
      title: 'Compound annual growth rate', path: '/api/calculator/cagr',
      read(v) {
        need(v.start, v.end, v.years);
        const body = { start_value: readNumber(v.start, 'Start value'), end_value: readNumber(v.end, 'End value'), years: readNumber(v.years, 'Years') };
        if (body.years <= 0) throw fail('Enter a number of years greater than zero.');
        return body;
      },
      shape: { cagr_percent: 'number', growth_multiple: 'number' },
      view: d => kv([['Annual growth rate', formatPercent(d.cagr_percent)], ['Growth multiple', formatValue(d.growth_multiple)]]),
    },
    weighted_average: {
      title: 'Average and weighted average', path: '/api/calculator/averages',
      read(v) {
        need(v.values);
        const values = readList(v.values, 'Values', { allowBlank: true });
        const weights = blank(v.weights) ? null : readList(v.weights, 'Weights', { allowBlank: true });
        if (weights && weights.length !== values.length) throw fail('Add one weight for each value, or clear Weights to use a simple average.');
        return { values, weights, missing: v.missing === 'Skip them' ? 'skip' : 'reject' };
      },
      shape: { mean: 'number', count_used: 'number', count_skipped: 'number', weight_total: 'number', weighted: 'boolean' },
      view(d) {
        const items = [['Mean', formatValue(d.mean)], ['Values used', formatValue(d.count_used)], ['Blank values skipped', formatValue(d.count_skipped)]];
        if (d.weighted) items.push(['Total weight', formatValue(d.weight_total)]);
        return kv(items, { title: 'Latest result' });
      },
    },
    fractions_ratios: {
      title: 'Fractions and ratios', path: '/api/calculator/fractions',
      read(v) {
        const operation = String(v.op || 'Add').toLowerCase();
        need(v.ln, v.ld, ...(operation === 'simplify' ? [] : [v.rn, v.rd]));
        const body = { operation, left: { numerator: readInteger(v.ln, 'Numerator'), denominator: readInteger(v.ld, 'Denominator') } };
        if (operation !== 'simplify') body.right = { numerator: readInteger(v.rn, 'Numerator'), denominator: readInteger(v.rd, 'Denominator') };
        return body;
      },
      shape: { numerator: 'string', denominator: 'string', mixed: 'object', decimal: 'string', is_integer: 'boolean' },
      view: d => kv([['Simplified fraction', `${d.numerator}/${d.denominator}`], ['Mixed number', formatMixed(d.mixed)], ['Decimal', d.decimal], ['Whole number', d.is_integer ? 'Yes' : 'No']]),
    },
    gcd_lcm: {
      title: 'GCD and LCM', path: '/api/calculator/gcd-lcm',
      read(v) { need(v.ints); return { integers: readList(v.ints, 'Whole numbers', { integer: true }) }; },
      shape: { gcd: 'string', lcm: 'string', count: 'number' },
      view: d => kv([['Greatest common divisor', d.gcd], ['Least common multiple', d.lcm], ['Numbers', formatValue(d.count)]]),
    },
    descriptive_statistics: {
      title: 'Descriptive statistics', path: '/api/calculator/statistics',
      read(v) { need(v.values); return { values: readList(v.values, 'Values'), kind: v.kind === 'Whole population' ? 'population' : 'sample' }; },
      shape: { count: 'number', sum: 'number', mean: 'number', median: 'number', modes: 'array', modes_truncated: 'boolean', no_mode: 'boolean', minimum: 'number', maximum: 'number', range: 'number' },
      view(d) {
        const modes = d.no_mode ? 'No mode' : `${d.modes.join(', ')}${d.modes_truncated ? ' (first 20 shown)' : ''}`;
        return kv([['Count', formatValue(d.count)], ['Sum', formatValue(d.sum)], ['Mean', formatValue(d.mean)], ['Median', formatValue(d.median)], ['Mode', modes],
          ['Minimum', formatValue(d.minimum)], ['Maximum', formatValue(d.maximum)], ['Range', formatValue(d.range)],
          ['Variance', d.variance === null ? `Not available (${d.variance_unavailable_reason || 'see note'})` : formatValue(d.variance)],
          ['Standard deviation', d.std_dev === null ? 'Not available' : formatValue(d.std_dev)]]);
      },
    },
    date_difference: {
      title: 'Date difference', path: '/api/calculator/date-differences',
      read(v) { need(v.start, v.end); return { start_date: readDate(v.start, 'Start date'), end_date: readDate(v.end, 'End date'), inclusive: v.inclusive === true }; },
      shape: { days: 'number', direction: 'string', years: 'number', months: 'number', rem_days: 'number', weeks: 'number', week_days: 'number' },
      view: d => kv([['Days between', formatValue(d.days)], ['Direction', d.direction], ['Years, months and days', `${d.years} years, ${d.months} months, ${d.rem_days} days`], ['Weeks and days', `${d.weeks} weeks, ${d.week_days} days`]],
        { title: 'Difference', note: 'Calendar dates only; no time of day or time zone.' }),
    },
    age_calculator: {
      title: 'Age', path: '/api/calculator/ages',
      read(v) {
        need(v.birth, v.asOf);
        const body = { birth_date: readDate(v.birth, 'Date of birth'), as_of_date: readDate(v.asOf, 'Age on date') };
        if (body.birth_date > body.as_of_date) throw fail('Choose a date on or after the date of birth.');
        return body;
      },
      shape: { years: 'number', months: 'number', days: 'number', total_days: 'number', next_birthday: 'string', days_to_next_birthday: 'number' },
      view: d => kv([['Age', `${d.years} years, ${d.months} months, ${d.days} days`], ['Total days lived', formatValue(d.total_days)], ['Next birthday', d.next_birthday], ['Days until next birthday', formatValue(d.days_to_next_birthday)]],
        { note: 'A birthday on 29 February counts as 28 February in other years.' }),
    },
    business_days: {
      title: 'Business days', path: '/api/calculator/business-days',
      read(v) {
        need(v.start, v.end);
        return { start_date: readDate(v.start, 'Start date'), end_date: readDate(v.end, 'End date'), inclusive: v.inclusive !== false,
          weekend: WEEKEND[v.weekend] || WEEKEND['Saturday and Sunday'], holidays: readHolidays(v.holidays) };
      },
      shape: { business_days: 'number', calendar_days: 'number', weekend_days: 'number', holidays_excluded: 'number', holidays_on_weekend: 'number', holidays_outside_range: 'number', duplicate_holidays: 'number' },
      view: d => kv([['Business days', formatValue(d.business_days)], ['Calendar days', formatValue(d.calendar_days)], ['Weekend days', formatValue(d.weekend_days)], ['Holidays excluded', formatValue(d.holidays_excluded)],
        ['Holidays on a weekend', formatValue(d.holidays_on_weekend)], ['Holidays outside the range', formatValue(d.holidays_outside_range)], ['Duplicate holidays ignored', formatValue(d.duplicate_holidays)]], { title: 'Latest result' }),
    },
    work_hours: {
      title: 'Work hours', path: '/api/calculator/work-hours',
      read(v) { need(v.rows); return { rows: readShifts(v.rows), time_zone: text(v.zone) || null }; },
      // "row 2: break must be shorter than the shift" is the marked shift row's message.
      clientError: message => (/row \d+: break must be shorter than the shift/i.test(message) ? shiftIssue(message) : message),
      shape: { rows: 'array', total_minutes: 'number', total_hours: 'number', weeks: 'array' },
      view(d) {
        const items = [['Total hours', formatValue(d.total_hours)], ['Total minutes', formatValue(d.total_minutes)]];
        for (const week of d.weeks) items.push([`Week ${week.iso_week}`, `${week.total_minutes} minutes`]);
        return kv(items);
      },
    },
    time_zone_converter: {
      title: 'Time zones', path: '/api/calculator/time-zone-conversions',
      read(v) {
        need(v.date, v.time, v.from, v.to);
        const toZones = text(v.to).split(/\r?\n|,/).map(zone => zone.trim()).filter(Boolean);
        if (!toZones.length) throw fail('Add at least one zone to convert to.');
        const body = { date: readDate(v.date, 'Date'), time: text(v.time), from_zone: text(v.from), to_zones: toZones };
        if (!CLOCK_PATTERN.test(body.time)) throw fail('Time needs the form HH:MM.');
        if (!body.from_zone) throw fail('Choose the time zone the time is in.');
        if (v.fold === 'Later') body.fold = 'later';
        else if (v.fold) body.fold = 'earlier';
        return body;
      },
      // Engine codes are API tokens; the page showed its own text for the two it maps.
      codes: {
        AMBIGUOUS_TIME: v => `${text(v.time)} happens twice on ${text(v.date)} in this zone because clocks go back. Choose which one you mean.`,
        NONEXISTENT_TIME: v => `${text(v.time)} does not exist on this date in this zone because clocks go forward. Choose another time.`,
      },
      shape: { utc: 'string', source: 'object', targets: 'array' },
      view(d) {
        const s = d.source;
        const items = [['Source time', `${s.local} ${s.abbreviation} (UTC${s.offset})`], ['UTC', d.utc]];
        for (const t of d.targets) items.push([t.zone, `${t.local} ${t.abbreviation} (UTC${t.offset})${t.day_shift ? ` · ${t.day_shift > 0 ? '+' : ''}${t.day_shift} day` : ''}`]);
        return kv(items);
      },
    },
    quadratic_solver: {
      title: 'Quadratic equation', path: '/api/calculator/quadratics',
      read(v) { need(v.a, v.b, v.c); return { a: readNumber(v.a, 'a'), b: readNumber(v.b, 'b'), c: readNumber(v.c, 'c') }; },
      shape: { kind: 'string', discriminant: 'number_or_null', roots: 'array', max_residual: 'number' },
      view: d => kv([['Type', KIND_TEXT[d.kind] || d.kind], ...(d.discriminant === null ? [] : [['Discriminant', formatValue(d.discriminant)]]),
        ['Roots', d.roots.length ? d.roots.map(formatRoot).join(' and ') : 'None'], ['Largest residual check', formatValue(d.max_residual)]]),
    },
    geometry: {
      title: 'Geometry', path: '/api/calculator/geometry',
      read(v) {
        const shape = String(v.shape || 'Circle').toLowerCase(), fields = GEOMETRY[shape];
        if (!fields) throw fail('Choose a shape.');
        const dims = [v.d1, v.d2, v.d3].slice(0, fields.length);
        need(...dims);
        const body = { shape, unit: v.unit || 'm' };
        fields.forEach((field, index) => { body[field] = readNumber(dims[index], GEOMETRY_LABELS[shape][index]); });
        return body;
      },
      shape: { shape: 'string', unit: 'string', measures: 'array' },
      view: d => kv(d.measures.map(m => [m.name, `${formatValue(m.value)} ${d.unit}${m.unit_power > 1 ? `^${m.unit_power}` : ''} (${m.formula})`])),
    },
  };
  for (const [id, spec] of Object.entries(SLICE)) {
    LEGACY[id] = {
      toolId: id, title: spec.title, codes: spec.codes, clientError: spec.clientError,
      request: v => ({ path: spec.path, body: spec.read(v) }),
      // Each of these results can be kept and exported (1.0.190 gave every one Save result and Export): the page
      // draws Save result and Download… for a view that says so.
      check: shaped(spec.shape), view: (...args) => ({ ...spec.view(...args), download: true }),
    };
  }

  /* ── one calculation: request → answer or the message the page showed ── */
  // An API error as the page showed it: a 422 names what to fix; 5xx, a dropped connection or an unreadable reply is an
  // operation failure; an engine code (NONEXISTENT_TIME: …) is never shown as text.
  function readError(id, status, body, values) {
    const def = LEGACY[id];
    if (!status || status >= 500 || !body || typeof body !== 'object') return OPERATION;
    const detail = typeof body.detail === 'string' ? body.detail : null;
    if (def.clientError && status < 500 && id === 'math_eval') return def.clientError(detail);
    if (!detail) return def.fallback || CHECK_INPUTS;
    const code = /^([A-Z][A-Z_]+): /.exec(detail);
    if (code) return def.codes && def.codes[code[1]] ? def.codes[code[1]](values) : 'Check the inputs and try again.';
    return def.clientError ? def.clientError(detail) : detail;
  }

  // The snapshot Copy, Save result and Download… use (officekitRenderCalculationActions).
  function snapshot(id, request, data, createdAt) {
    const def = LEGACY[id];
    if (def.noSnapshot) return null;
    const title = typeof def.title === 'function' ? def.title(request) : def.title || UTILITY[id].title;
    const inputs = def.inputs ? def.inputs(request) : request.body;
    return { toolId: def.toolId, title, createdAt, savedAt: createdAt, inputs: JSON.parse(JSON.stringify(inputs)), result: JSON.parse(JSON.stringify(data)) };
  }

  function answer(id, request, data, values) {
    const def = LEGACY[id];
    if (def.check) def.check(data, request.body);
    else utilityCheck(id === 'everyday_percentages' ? request.operation : id, data, request.body);
    return def.view(data, request.body, values, request);
  }

  /* ── Reuse inputs (Phase E): 1.0.190 reuseSavedResultInputs and the slice's restore(), as this page's field values ── */
  const S = value => (value === null || value === undefined ? '' : String(value));
  const L = list => (Array.isArray(list) ? list.map(S).join('\n') : '');
  const cap = value => S(value).charAt(0).toUpperCase() + S(value).slice(1);
  const PERCENT = { percent_of: i => ({ percent: S(i.percent), value: S(i.value) }), percentage_change: i => ({ original: S(i.original_value), newValue: S(i.new_value) }),
    discount: i => ({ price: S(i.price), discount: S(i.discount_percent) }) };
  const RESTORE = {
    'calculator.loan-emi': ['loan_emi', i => ({ principal: S(i.principal), rate: S(i.annual_interest_rate), years: S(i.tenure_years) })],
    'calculator.compound-interest': ['compound_interest', i => ({ principal: S(i.principal), rate: S(i.annual_rate), years: S(i.years), monthly: S(i.monthly_contribution),
      freq: Object.keys(FREQ).find(k => FREQ[k] === i.compound_freq) || 'Monthly' })],
    'calculator.vat-sales-tax': ['vat_salestax', i => ({ amount: S(i.amount), rate: S(i.tax_rate_percent), inclusive: i.is_inclusive === true })],
    'calculator.freelance-rate': ['freelance_rate', i => ({ target: S(i.target_annual_take_home), hours: S(i.billable_hours_per_week), vacation: S(i.vacation_weeks),
      tax: S(i.tax_rate_percent), expenses: S(i.business_expenses_annual) })],
    margin_markup: ['margin_markup', i => ({ cost: S(i.cost), revenue: S(i.revenue) })],
    break_even: ['break_even', i => ({ fixed: S(i.fixed_costs), price: S(i.price_per_unit), cost: S(i.cost_per_unit) })],
    simple_interest: ['simple_interest', i => ({ principal: S(i.principal), rate: S(i.annual_rate_percent), time: S(i.time_value), unit: i.time_unit === 'months' ? 'Months' : 'Years' })],
    depreciation: ['depreciation', i => ({ cost: S(i.asset_cost), salvage: S(i.salvage_value), life: S(i.useful_life_years) })],
    everyday_percentages: ['everyday_percentages', i => Object.hasOwn(PERCENT, i.operation) && { mode: Object.keys(PERCENT_MODE).find(k => PERCENT_MODE[k] === i.operation), ...PERCENT[i.operation](i) }],
    math_eval: ['math_eval', i => ({ expr: S(i.expression), angle: i.angle_mode === 'degrees' ? 'Degrees' : 'Radians' })],
    // Older saves hold a value and a unit id; the one field reads them as "5.6 kilometer" (1.0.190 did the same).
    units_convert: ['units_convert', i => ({ query: typeof i.query === 'string' ? i.query : `${S(i.value)} ${S(i.from_unit)}` })],
    roi: ['roi', i => ({ invested: S(i.invested), returned: S(i.returned), fees: S(i.fees) })],
    cagr: ['cagr', i => ({ start: S(i.start_value), end: S(i.end_value), years: S(i.years) })],
    weighted_average: ['weighted_average', i => ({ values: L(i.values), weights: L(i.weights), missing: i.missing === 'skip' ? 'Skip them' : 'Reject the list' })],
    fractions_ratios: ['fractions_ratios', i => ({ op: cap(i.operation), ln: S(i.left && i.left.numerator), ld: S(i.left && i.left.denominator),
      ...(i.right ? { rn: S(i.right.numerator), rd: S(i.right.denominator) } : {}) })],
    gcd_lcm: ['gcd_lcm', i => ({ ints: L(i.integers) })],
    descriptive_statistics: ['descriptive_statistics', i => ({ values: L(i.values), kind: i.kind === 'population' ? 'Whole population' : 'Sample' })],
    date_difference: ['date_difference', i => ({ start: S(i.start_date), end: S(i.end_date), inclusive: i.inclusive === true })],
    age_calculator: ['age_calculator', i => ({ birth: S(i.birth_date), asOf: S(i.as_of_date) })],
    business_days: ['business_days', i => ({ start: S(i.start_date), end: S(i.end_date), inclusive: i.inclusive !== false,
      weekend: Object.keys(WEEKEND).find(k => JSON.stringify(WEEKEND[k]) === JSON.stringify(i.weekend)) || 'Saturday and Sunday', holidays: L(i.holidays) })],
    work_hours: ['work_hours', i => ({ rows: Array.isArray(i.rows) ? i.rows.map(r => [r && r.date, r && r.start, r && r.end, r && r.break_minutes].filter(p => p !== null && p !== undefined).join(' ')).join('\n') : '',
      zone: S(i.time_zone) })],
    time_zone_converter: ['time_zone_converter', i => ({ date: S(i.date), time: S(i.time), from: S(i.from_zone), to: L(i.to_zones),
      fold: i.fold === 'later' ? 'Later' : i.fold === 'earlier' ? 'Earlier (before clocks go back)' : null })],
    quadratic_solver: ['quadratic_solver', i => ({ a: S(i.a), b: S(i.b), c: S(i.c) })],
    geometry: ['geometry', i => Object.hasOwn(GEOMETRY, i.shape) && { shape: cap(i.shape), unit: S(i.unit), ...Object.fromEntries(GEOMETRY[i.shape].map((f, k) => [`d${k + 1}`, S(i[f])])) }],
  };
  // {id, values} for the calculator page, or null when the saved inputs can't be put back.
  function restore(snapshot) {
    const entry = snapshot && Object.hasOwn(RESTORE, snapshot.toolId) ? RESTORE[snapshot.toolId] : null, inputs = snapshot && snapshot.inputs;
    if (!entry || !inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return null;
    const values = entry[1](inputs);
    return values ? { id: entry[0], values } : null;
  }

  /* ── the field a message is about (1.0.190 set aria-invalid and aria-describedby on it, field by field) ── */
  const FAULTS = {
    vat_salestax: [[/^Enter an amount from/, 'amount'], [/^Enter a rate from/, 'rate']],
    freelance_rate: [[/^Enter at least 1 billable/, 'hours']],
    break_even: [[/^Enter fixed costs from/, 'fixed'], [/^Enter (?:a )?price per unit/, 'price'], [/^Enter variable cost per unit from/, 'cost']],
    simple_interest: [[/^Enter a principal within/, 'principal']],
    depreciation: [[/^Salvage value must be less/, 'salvage']],
    everyday_percentages: [[/^Enter an original value greater/, 'original']],
    roi: [[/^Initial investment must/, 'invested']],
    cagr: [[/^Enter a number of years greater/, 'years']],
    weighted_average: [[/^Add one weight for each value/, 'weights', true]],
    business_days: [[/^Enter real dates as YYYY-MM-DD/, 'holidays', true]],
    work_hours: [[/^Shift (\d+)[ :]/, 'rows']],
    time_zone_converter: [[/ does not exist on this date in this zone /, 'time', true]],
    math_eval: [[/^Check the expression syntax/, 'expr']],
  };
  // {field, row, focus, polite}: the page field at fault, the shift row when it names one, whether 1.0.190 moved the
  // caret there, and whether it spoke the message politely (a correctable expression) rather than as an alert. Null
  // when the message is about no one field ("Fill in every field…", a failed request).
  function fault(id, message) {
    const rules = Object.hasOwn(FAULTS, id) ? FAULTS[id] : [], said = String(message ?? '');
    for (const [pattern, field, focus] of rules) {
      const found = pattern.exec(said);
      if (found) return { field, row: found[1] ? Number(found[1]) : null, focus: focus === true, polite: id === 'math_eval' };
    }
    return null;
  }

  const has = id => Object.hasOwn(LEGACY, id);
  window.OfficeKitCalculators = Object.freeze({
    has, ids: Object.keys(LEGACY), fault,
    request: (id, values) => LEGACY[id].request(values),
    answer, readError, snapshot, restore,
    answerOnly: id => LEGACY[id].answerOnly === true,
    HINT, OPERATION,
  });
})(window);
