// Saved-result snapshots, moved unchanged from the 1.0.190 page: field units (legacy/index.html
// officekitResultFieldUnit + the calculators slice's OfficeKitCalculatorFieldUnit), labels and display values
// (officekitResultFieldLabel/DisplayValue/SavedResultSummary), the copy text (assets/officekit-results.js
// snapshotText) and the export request (officekitBuildResultExportRequest). Calculators (D1) and History (E) use them.
(function (window) {
  'use strict';
  const SLICE_TOOLS = new Set(['roi', 'cagr', 'weighted_average', 'fractions_ratios', 'gcd_lcm', 'descriptive_statistics', 'date_difference',
    'age_calculator', 'business_days', 'work_hours', 'time_zone_converter', 'quadratic_solver', 'geometry']);

  function sliceUnit(snapshot, name, section) {
    const toolId = snapshot && snapshot.toolId;
    if (!SLICE_TOOLS.has(toolId)) return undefined;
    if (section === 'inputs') {
      if (toolId === 'cagr' && name === 'years') return 'years';
      if (toolId === 'geometry' && ['radius', 'width', 'height', 'length', 'a', 'b', 'c'].includes(name)) return snapshot.inputs?.unit ?? null;
      return null;
    }
    if (toolId === 'roi' && name === 'roi_percent') return '%';
    if (toolId === 'cagr' && name === 'cagr_percent') return '%';
    if (toolId === 'age_calculator' && ['years', 'months', 'days'].includes(name)) return name;
    if (toolId === 'date_difference' && ['years', 'months'].includes(name)) return name;
    if (toolId === 'date_difference' && name === 'rem_days') return 'days';
    if (toolId === 'date_difference' && name === 'weeks') return 'weeks';
    if (toolId === 'work_hours' && name === 'total_hours') return 'hours';
    if (toolId === 'work_hours' && name === 'total_minutes') return 'minutes';
    return null;
  }

  function fieldUnit(snapshot, name, section = 'results') {
    const slice = sliceUnit(snapshot, name, section);
    if (slice !== undefined) return slice;
    if (section === 'table' && ['month', 'year'].includes(name)) return null;
    const toolId = snapshot?.toolId;
    if (toolId === 'units_convert') {
      if (name === 'value' && section === 'inputs') return snapshot.inputs.from_unit;
      if (name === 'result' && section === 'results') return snapshot.inputs.to_unit;
      return null;
    }
    if (toolId === 'calculator.vat-sales-tax' && ['amount', 'net_amount', 'tax_amount', 'gross_amount'].includes(name)) return null;
    const financialTools = ['calculator.loan-emi', 'calculator.compound-interest', 'calculator.vat-sales-tax', 'calculator.freelance-rate', 'margin_markup', 'break_even', 'simple_interest', 'depreciation'];
    if (!financialTools.includes(toolId)) return null;
    if (['annual_interest_rate', 'annual_rate', 'tax_rate_percent', 'annual_rate_percent', 'gross_margin_percent', 'markup_percent'].includes(name)) return '%';
    if (['tenure_years', 'years', 'year', 'useful_life_years', 'time_in_years'].includes(name)) return 'years';
    if (['tenure_months', 'month'].includes(name)) return 'months';
    if (name === 'time_value' && toolId === 'simple_interest') return ['years', 'months'].includes(snapshot.inputs.time_unit) ? snapshot.inputs.time_unit : null;
    if (['billable_hours_per_week'].includes(name)) return 'hours/week';
    if (name === 'total_annual_billable_hours') return 'hours';
    if (name === 'vacation_weeks') return 'weeks';
    if (!toolId.startsWith('calculator.')) return null;
    if (name === 'recommended_hourly_rate') return '$/hour';
    if (name === 'recommended_day_rate') return '$/day';
    const moneyFields = ['principal', 'monthly_emi', 'total_interest', 'total_payment', 'payment', 'principal_paid', 'interest_paid', 'remaining_balance', 'monthly_contribution', 'future_value', 'total_invested', 'total_interest_earned', 'total_balance', 'amount', 'net_amount', 'tax_amount', 'gross_amount', 'target_annual_take_home', 'business_expenses_annual', 'gross_annual_revenue_needed'];
    return moneyFields.includes(name) ? '$' : null;
  }

  // The currency every calculator shows: the one chosen beside a money field, kept on this Mac, else the region's own.
  const CURRENCY_KEY = 'officekit.currency';
  const REGION_CURRENCY = { US: 'USD', GB: 'GBP', IN: 'INR', CA: 'CAD', AU: 'AUD', NZ: 'NZD', JP: 'JPY', CN: 'CNY', KR: 'KRW', SG: 'SGD', HK: 'HKD', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', PL: 'PLN', AE: 'AED', SA: 'SAR', ZA: 'ZAR', BR: 'BRL', MX: 'MXN', TR: 'TRY', ID: 'IDR', PH: 'PHP', TH: 'THB', MY: 'MYR', NG: 'NGN' };
  const EURO = new Set(['AT', 'BE', 'CY', 'DE', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'SI', 'SK']);
  let chosen = '';
  const store = () => { try { return window.localStorage || null; } catch (_) { return null; } };
  function currency() {
    if (chosen) return chosen;
    const kept = store(), saved = kept && kept.getItem(CURRENCY_KEY);
    if (/^[A-Z]{3}$/.test(saved || '')) return chosen = saved;
    const region = /-([A-Z]{2})\b/.exec((kept && window.navigator && window.navigator.language) || '');
    return chosen = region ? (EURO.has(region[1]) ? 'EUR' : REGION_CURRENCY[region[1]] || 'USD') : 'USD';
  }
  function setCurrency(code) {
    if (!/^[A-Z]{3}$/.test(code)) return;
    chosen = code;
    try { store().setItem(CURRENCY_KEY, code); } catch (_) { /* private window: kept until the app closes */ }
  }
  const moneyFormat = (code = currency()) => new Intl.NumberFormat(undefined, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' });
  const sign = code => moneyFormat(code).formatToParts(0).find(part => part.type === 'currency').value;
  // A result's own currency: the one kept with it, '$' for a save from before that was kept, else the one chosen now.
  const currencyOf = snapshot => (/^[A-Z]{3}$/.test(snapshot?.inputs?.currency || '') ? snapshot.inputs.currency : snapshot?.id ? 'USD' : currency());
  const usd = (value, code) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('OfficeKit returned an invalid monetary result.');
    return moneyFormat(code).format(value);
  };
  // '$' names a money field inside the app; a person reads the chosen currency's own sign.
  const shownUnit = (unit, snapshot) => (typeof unit === 'string' ? unit.replace(/^\$/, () => sign(currencyOf(snapshot))) : unit);
  // What History keeps: a result with money in it says which currency it was in.
  const withCurrency = snapshot => (snapshot && [['inputs', snapshot.inputs], ['results', snapshot.result]].some(([section, data]) =>
    Object.keys(data || {}).some(name => fieldUnit(snapshot, name, section)?.startsWith('$')))
    ? { ...snapshot, inputs: { ...snapshot.inputs, currency: currency() } } : snapshot);

  function fieldLabel(name, snapshot = null) {
    const labels = {
      monthly_emi: 'Monthly payment', total_payment: 'Total paid', tenure_months: 'Term', tenure_years: 'Term',
      future_value: 'Future value', recommended_hourly_rate: 'Hourly rate', recommended_day_rate: 'Day rate',
      time_value: 'Duration', time_unit: 'Duration unit', from_unit: 'From', to_unit: 'To',
      is_inclusive: 'Tax included', angle_mode: 'Angle mode', gross_margin_percent: 'Gross margin', markup_percent: 'Markup',
    };
    if (name === 'principal' && snapshot?.toolId === 'calculator.loan-emi') return 'Loan amount';
    const label = labels[name] || String(name).replaceAll('_', ' ');
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  function displayValue(snapshot, name, value, section = 'results') {
    if (value === null) return 'Undefined';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value !== 'number') return typeof value === 'string' ? value : JSON.stringify(value);
    const unit = fieldUnit(snapshot, name, section);
    if (unit?.startsWith('$')) {
      const formatted = usd(value, currencyOf(snapshot));
      return unit === '$' ? formatted : `${formatted} / ${unit.slice(2)}`;
    }
    const smallOrLarge = value !== 0 && (Math.abs(value) < 1e-9 || Math.abs(value) >= 1e15);
    const number = new Intl.NumberFormat(undefined, smallOrLarge ? { notation: 'scientific', maximumSignificantDigits: 12 } : { maximumFractionDigits: 12 }).format(value);
    if (unit && unit !== '%') {
      const singularUnit = { years: 'year', months: 'month', weeks: 'week', hours: 'hour' }[unit] || unit;
      try { return new Intl.NumberFormat(undefined, { style: 'unit', unit: singularUnit, unitDisplay: 'long', maximumFractionDigits: 12 }).format(value); }
      catch (error) { if (error.name !== 'RangeError') throw error; }
    }
    return unit === '%' ? `${number}%` : unit ? `${number} ${unit.replaceAll('_', ' ')}` : number;
  }

  // The first three plain results, as the Export result sheet and History list show them.
  function summary(snapshot) {
    const values = snapshot.result && typeof snapshot.result === 'object'
      ? Object.entries(snapshot.result).filter(([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value)).slice(0, 3) : [];
    return values.map(([name, value]) => [fieldLabel(name, snapshot), displayValue(snapshot, name, value)]);
  }

  // Rows in the snapshot's tables (the export sheet's "N detail rows").
  const tableRows = snapshot => Object.values(snapshot.result || {})
    .filter(value => Array.isArray(value) && value.every(row => row && typeof row === 'object')).reduce((total, table) => total + table.length, 0);

  // assets/officekit-results.js snapshotText, unchanged.
  const humanLabel = key => String(key).replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, character => character.toUpperCase());
  const valueText = value => value === null || value === undefined ? 'Unavailable' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const cellText = value => valueText(value).replace(/[\t\r\n]+/g, ' ');
  function tableText(rows, unitFor = () => null) {
    const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
    return [keys.map(key => `${humanLabel(key)}${unitFor(key) ? ` (${unitFor(key)})` : ''}`).join('\t'), ...rows.map(row => keys.map(key => cellText(row[key])).join('\t'))].join('\n');
  }
  function snapshotText(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') throw Error('Select a complete result first.');
    const lines = [snapshot.title || 'OfficeKit result'];
    const unitFor = (key, section) => shownUnit(snapshot.units?.[section]?.[key] ?? fieldUnit(snapshot, key, section), snapshot);
    for (const [label, data] of [['Inputs', snapshot.inputs], ['Results', snapshot.result]]) {
      if (!data || typeof data !== 'object') continue;
      lines.push('', label);
      for (const [key, value] of Object.entries(data)) {
        if (Array.isArray(value) && value.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
          lines.push(humanLabel(key), tableText(value, name => unitFor(name, 'table')));
        } else {
          const unit = unitFor(key, label === 'Inputs' ? 'inputs' : 'results');
          lines.push(`${humanLabel(key)}: ${valueText(value)}${unit ? ` ${unit}` : ''}`);
        }
      }
    }
    if (Array.isArray(snapshot.assumptions) && snapshot.assumptions.length) lines.push('', 'Assumptions', ...snapshot.assumptions.map(valueText));
    else if (typeof snapshot.assumptions === 'string' && snapshot.assumptions) lines.push('', 'Assumptions', snapshot.assumptions);
    return lines.join('\n');
  }

  function exportValue(name, value, snapshot = null, section = 'results') {
    let safeValue = value;
    if (safeValue !== null && typeof safeValue === 'object') safeValue = JSON.stringify(safeValue);
    if (typeof safeValue === 'string' && safeValue.length > 10_000) throw new Error('Result text exceeds the export limit.');
    if (!(safeValue === null || typeof safeValue === 'string' || typeof safeValue === 'boolean' ||
      (typeof safeValue === 'number' && Number.isFinite(safeValue)))) {
      throw new Error('The result contains a value that cannot be exported.');
    }
    if (typeof name !== 'string' || !name || name.length > 160) throw new Error('A result field name is invalid.');
    return { name, value: safeValue, unit: shownUnit(fieldUnit(snapshot, name, section), snapshot) };
  }

  const FORMATS = ['markdown', 'html', 'json', 'csv', 'xlsx', 'pptx', 'pdf', 'png', 'jpeg'];
  const MEDIA_TYPES = {
    markdown: 'text/markdown', html: 'text/html', json: 'application/json', csv: 'text/csv',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    pdf: 'application/pdf', png: 'image/png', jpeg: 'image/jpeg',
  };

  function exportRequest(snapshot, format, includeAttribution) {
    if (!FORMATS.includes(format)) throw new Error('Choose a supported export format.');
    if (!snapshot || typeof snapshot !== 'object' ||
      typeof snapshot.toolId !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,119}$/.test(snapshot.toolId) ||
      typeof snapshot.title !== 'string' || !snapshot.title.trim() || snapshot.title.length > 160 ||
      !Number.isFinite(Date.parse(snapshot.createdAt || snapshot.savedAt || '')) ||
      typeof (snapshot.createdAt || snapshot.savedAt) !== 'string' || (snapshot.createdAt || snapshot.savedAt).length > 40 ||
      !snapshot.inputs || typeof snapshot.inputs !== 'object' || Array.isArray(snapshot.inputs) ||
      !snapshot.result || typeof snapshot.result !== 'object' || Array.isArray(snapshot.result)) {
      throw new Error('This saved result is invalid or incomplete.');
    }
    const inputs = Object.entries(snapshot.inputs).map(([name, value]) => exportValue(name, value, snapshot, 'inputs'));
    const results = [], assumptions = [], tables = [];
    if (inputs.length > 1_000) throw new Error('This result has too many inputs to export.');
    for (const [name, value] of Object.entries(snapshot.result)) {
      if (name === 'preview_schedule' && Array.isArray(snapshot.result.schedule)) continue;
      if (/^assumptions$/i.test(name) && value && typeof value === 'object' && !Array.isArray(value)) {
        const pairs = Object.entries(value);
        if (pairs.length > 100) throw new Error('This result has too many assumptions to export.');
        for (const [assumption, detail] of pairs) {
          const note = `${assumption}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
          if (note.length > 10_000) throw new Error('An assumption exceeds the export text limit.');
          assumptions.push(note);
        }
      } else if (/assumption/i.test(name) && Array.isArray(value)) {
        if (value.length > 100) throw new Error('This result has too many assumptions to export.');
        for (const note of value) {
          const text = typeof note === 'string' ? note : JSON.stringify(note);
          if (!text || text.length > 10_000) throw new Error('An assumption exceeds the export text limit.');
          assumptions.push(text);
        }
      } else if (Array.isArray(value) && value.length && value.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
        const columns = [...new Set(value.flatMap(row => Object.keys(row)))];
        if (value.length > 10_000 || columns.length < 1 || columns.length > 40) throw new Error('A result table exceeds the export row or column limit.');
        if (tables.length >= 20) throw new Error('This result has too many tables to export.');
        tables.push({ title: name, columns, rows: value.map(row => columns.map(column =>
          Object.hasOwn(row, column) ? exportValue(column, row[column], snapshot).value : null)) });
      } else {
        results.push(exportValue(name, value, snapshot));
      }
    }
    if (results.length > 1_000) throw new Error('This result has too many output values to export.');
    if (!inputs.length && !results.length && !tables.length && !assumptions.length) throw new Error('This result has no exportable values.');
    return {
      format, tool_id: snapshot.toolId, title: snapshot.title.trim(), created_at: snapshot.createdAt || snapshot.savedAt,
      inputs, results, assumptions, tables, include_attribution: includeAttribution === true,
    };
  }

  const exportFileName = (toolId, format) => `${toolId}-result.${{ markdown: 'md', jpeg: 'jpg' }[format] || format}`;

  window.OfficeKitResults = Object.freeze({ fieldUnit, fieldLabel, displayValue, summary, tableRows, snapshotText, exportRequest, exportFileName, MEDIA_TYPES, usd, currency, setCurrency, sign, withCurrency });
})(window);
