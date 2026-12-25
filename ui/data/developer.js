// The 1.0.190 developer and network clients (Phase D2), moved unchanged from legacy/index.html: the
// /api/devtools/process and /api/crypto/hashes clients (12204-12298), the network request and answer checks
// (7669-7836), the DNS explanations (7838-) and the API error reader (3830). Only the wrapper is new.
(function (window) {
  'use strict';
  const officekitApiUrl = path => window.OfficeKitApi.url(path);
  const fetch = (...args) => window.fetch(...args);
async function officekitReadApiResponse(response) {
    if (response.ok) return response.status === 204 ? null : response.json();
    let detail = `OfficeKit request failed (${response.status})`;
    try {
        const payload = await response.json();
        if (typeof payload.detail === 'string' && payload.detail) detail = payload.detail;
        // Typed refusals ({code, message}) carry fixed copy; only the message is shown.
        else if (payload.detail && typeof payload.detail.code === 'string' && typeof payload.detail.message === 'string' && payload.detail.message) detail = payload.detail.message;
        else if (payload.error && typeof payload.error.message === 'string' && payload.error.message) detail = payload.error.message;
    } catch (_) { /* Keep the safe status-based message for non-JSON failures. */ }
    throw new Error(detail);
}
const OFFICEKIT_NETWORK_STATUSES = Object.freeze({
    dns: new Set(['success', 'nxdomain', 'no_records', 'timed_out', 'resolver_error']),
    ping: new Set(['reachable', 'partial_loss', 'no_reply', 'incomplete', 'permission_denied', 'timed_out'])
});
const OFFICEKIT_DNS_RECORD_TYPES = Object.freeze(['A', 'AAAA', 'CNAME', 'NS', 'MX', 'TXT']);
// SPF and DKIM are TXT lookups at fixed names; "All record types" stays the six plain ones.
const OFFICEKIT_DNS_SELECTABLE_TYPES = Object.freeze([...OFFICEKIT_DNS_RECORD_TYPES, 'SPF', 'DKIM']);
const OFFICEKIT_DKIM_SELECTOR = /^[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?)*$/i;

function officekitNetworkExactKeys(value, keys) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function officekitNetworkFinite(value, min, max) {
    return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function officekitNetworkValidIp(value) {
    if (typeof value !== 'string' || value.length > 45) return false;
    const ipv4 = value.split('.');
    if (ipv4.length === 4 && ipv4.every(part => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255)) return true;
    if (!value.includes(':') || value.includes('%')) return false;
    try { return new URL(`http://[${value}]/`).hostname.toLowerCase() === `[${value.toLowerCase()}]`; } catch (_) { return false; }
}

function officekitNetworkAddressMatchesFamily(value, family, allowScope = false) {
    if (typeof value !== 'string' || value.length > 128) return false;
    const [address, scope, extra] = value.split('%');
    if (extra !== undefined || (scope !== undefined && (!allowScope || family !== 'IPv6' || !/^[A-Za-z0-9_.-]{1,64}$/.test(scope)))) return false;
    if (!officekitNetworkValidIp(address)) return false;
    return family === 'IPv4' ? !address.includes(':') : family === 'IPv6' && address.includes(':');
}

function officekitNetworkValidRequest(kind, payload) {
    if (kind === 'dns') {
        const keys = Object.keys(payload || {});
        const required = ['hostname', 'record_type', 'timeout_seconds'];
        const optional = ['nameserver', 'selector'];
        return required.every(key => keys.includes(key)) && keys.every(key => required.includes(key) || optional.includes(key)) &&
            typeof payload.hostname === 'string' && payload.hostname.length > 0 && payload.hostname.length <= 253 && payload.hostname === payload.hostname.trim() &&
            [...OFFICEKIT_DNS_SELECTABLE_TYPES, 'ALL'].includes(payload.record_type) && officekitNetworkFinite(payload.timeout_seconds, 0.2, 5) &&
            (!keys.includes('nameserver') || officekitNetworkValidIp(payload.nameserver)) &&
            (payload.record_type === 'DKIM' ? typeof payload.selector === 'string' && payload.selector.length <= 63 && OFFICEKIT_DKIM_SELECTOR.test(payload.selector) : !keys.includes('selector'));
    }
    if (kind === 'ping') return officekitNetworkExactKeys(payload, ['target', 'count', 'timeout_seconds']) && typeof payload.target === 'string' && payload.target.length > 0 && payload.target.length <= 253 && payload.target === payload.target.trim() && !/[\s/:?#@]/.test(payload.target) && Number.isInteger(payload.count) && payload.count >= 1 && payload.count <= 10 && officekitNetworkFinite(payload.timeout_seconds, 0.1, 10);
    if (kind === 'interfaces') return officekitNetworkExactKeys(payload, ['include_addresses']) && typeof payload.include_addresses === 'boolean';
    return false;
}

async function officekitNetworkRequest(kind, payload, fetchImpl = fetch) {
    const paths = { dns: '/api/network/dns', ping: '/api/network/ping', interfaces: '/api/network/interfaces' };
    if (!Object.hasOwn(paths, kind)) throw new Error('Choose a supported network diagnostic.');
    if (!officekitNetworkValidRequest(kind, payload)) throw new Error('Network diagnostic inputs are invalid or out of range.');
    const response = await fetchImpl(officekitApiUrl(paths[kind]), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const result = await officekitReadApiResponse(response);
    if (!officekitValidateNetworkResponse(kind, result, payload)) throw new Error('OfficeKit received an incomplete or inconsistent network result.');
    return result;
}

async function officekitNetworkQueryDns({ hostname, recordType, nameserver, selector, timeoutSeconds }, requestImpl = officekitNetworkRequest) {
    if (typeof hostname !== 'string' || !hostname.trim() || hostname.length > 253 || !['ALL', ...OFFICEKIT_DNS_SELECTABLE_TYPES].includes(recordType) || !officekitNetworkFinite(timeoutSeconds, 0.2, 5) || (nameserver && !officekitNetworkValidIp(nameserver)) ||
        (recordType === 'DKIM' && !(typeof selector === 'string' && selector.trim().length <= 63 && OFFICEKIT_DKIM_SELECTOR.test(selector.trim())))) {
        throw new Error(recordType === 'DKIM' ? 'Enter the DKIM selector from your mail provider (for example google or selector1).' : 'Network diagnostic inputs are invalid or out of range.');
    }
    const recordTypes = recordType === 'ALL' ? OFFICEKIT_DNS_RECORD_TYPES : [recordType];
    const basePayload = { hostname: hostname.trim(), timeout_seconds: timeoutSeconds };
    if (nameserver) basePayload.nameserver = nameserver;
    return Promise.allSettled(recordTypes.map(type => requestImpl('dns', { ...basePayload, record_type: type, ...(type === 'DKIM' ? { selector: selector.trim().toLowerCase() } : {}) })));
}

function officekitValidateNetworkResponse(kind, result, request) {
    if (kind === 'dns') {
        if (!officekitNetworkExactKeys(result, ['hostname', 'record_type', 'status', 'records', 'truncated', 'nameserver', 'duration_ms']) ||
            typeof result.hostname !== 'string' || result.hostname.length > 253 || result.record_type !== request.record_type ||
            !OFFICEKIT_NETWORK_STATUSES.dns.has(result.status) || !Array.isArray(result.records) || result.records.length > 100 ||
            typeof result.truncated !== 'boolean' || !(result.nameserver === null || (typeof result.nameserver === 'string' && officekitNetworkValidIp(result.nameserver))) ||
            !officekitNetworkFinite(result.duration_ms, 0, 10_000)) return false;
        if (request.nameserver ? result.nameserver === null : result.nameserver !== null) return false;
        const validRecords = result.records.every(record => {
            if (request.record_type === 'MX') return officekitNetworkExactKeys(record, ['preference', 'exchange']) && Number.isInteger(record.preference) && record.preference >= 0 && record.preference <= 65535 && typeof record.exchange === 'string' && record.exchange.length > 0 && record.exchange.length <= 253;
            return typeof record === 'string' && record.length > 0 && record.length <= 65_536 && (request.record_type === 'A' ? officekitNetworkAddressMatchesFamily(record, 'IPv4') : request.record_type === 'AAAA' ? officekitNetworkAddressMatchesFamily(record, 'IPv6') : true);
        });
        if (!validRecords) return false;
        return result.status === 'success' ? result.records.length > 0 : ['nxdomain', 'no_records', 'timed_out', 'resolver_error'].includes(result.status) && result.records.length === 0;
    }
    if (kind === 'ping') {
        if (!officekitNetworkExactKeys(result, ['target', 'status', 'packets_sent', 'packets_received', 'packet_loss_percent', 'latency_ms']) ||
            result.target !== request.target || !OFFICEKIT_NETWORK_STATUSES.ping.has(result.status)) return false;
        const allNull = result.packets_sent === null && result.packets_received === null && result.packet_loss_percent === null && result.latency_ms === null;
        if (['incomplete', 'permission_denied', 'timed_out'].includes(result.status)) return allNull;
        if (!Number.isInteger(result.packets_sent) || result.packets_sent !== request.count || !Number.isInteger(result.packets_received) || result.packets_received < 0 || result.packets_received > result.packets_sent || !officekitNetworkFinite(result.packet_loss_percent, 0, 100)) return false;
        if (result.status === 'reachable' && (result.packets_received !== result.packets_sent || result.packet_loss_percent !== 0)) return false;
        if (result.status === 'no_reply' && (result.packets_received !== 0 || result.packet_loss_percent !== 100)) return false;
        if (result.status === 'partial_loss' && (result.packets_received <= 0 || result.packets_received >= result.packets_sent || Math.abs(result.packet_loss_percent - (100 * (result.packets_sent - result.packets_received) / result.packets_sent)) > 0.01)) return false;
        if (result.latency_ms === null) return true;
        const latencyKeys = Object.hasOwn(result.latency_ms || {}, 'stddev') ? ['min', 'avg', 'max', 'stddev'] : ['min', 'avg', 'max'];
        if (latencyKeys.length === 4 && result.latency_ms.stddev !== null && !officekitNetworkFinite(result.latency_ms.stddev, 0, 1_000_000)) return false;
        return officekitNetworkExactKeys(result.latency_ms, latencyKeys) && officekitNetworkFinite(result.latency_ms.min, 0, 1_000_000) && officekitNetworkFinite(result.latency_ms.avg, result.latency_ms.min, 1_000_000) && officekitNetworkFinite(result.latency_ms.max, result.latency_ms.avg, 1_000_000) && result.packets_received > 0;
    }
    if (kind === 'interfaces') {
        const interfaceKeys = Object.hasOwn(result || {}, 'active') ? ['include_addresses', 'privacy_notice', 'interfaces', 'truncated', 'active'] : ['include_addresses', 'privacy_notice', 'interfaces', 'truncated'];
        if (result?.active != null && !(officekitNetworkExactKeys(result.active, ['interface', 'link_type', 'router', 'dns_servers']) && typeof result.active.interface === 'string' && result.active.interface.length > 0 && result.active.interface.length <= 128 &&
            ['wifi', 'wired', 'unknown'].includes(result.active.link_type) && (result.active.router === null || officekitNetworkValidIp(result.active.router)) &&
            Array.isArray(result.active.dns_servers) && result.active.dns_servers.length <= 8 && result.active.dns_servers.every(officekitNetworkValidIp) &&
            (request.include_addresses || (result.active.router === null && result.active.dns_servers.length === 0)))) return false;
        if (!officekitNetworkExactKeys(result, interfaceKeys) || result.include_addresses !== request.include_addresses || typeof result.privacy_notice !== 'string' || result.privacy_notice.length > 160 || !Array.isArray(result.interfaces) || result.interfaces.length > 64 || typeof result.truncated !== 'boolean') return false;
        return result.interfaces.every(item => officekitNetworkExactKeys(item, ['name', 'is_up', 'address_count', 'addresses_hidden', 'addresses']) && typeof item.name === 'string' && item.name.length > 0 && item.name.length <= 128 && (item.is_up === null || typeof item.is_up === 'boolean') && Number.isInteger(item.address_count) && item.address_count >= 0 && item.address_count <= 2048 && typeof item.addresses_hidden === 'boolean' && item.addresses_hidden === (!request.include_addresses && item.address_count > 0) && Array.isArray(item.addresses) && item.addresses.length <= 32 && item.addresses.length <= item.address_count && (request.include_addresses || item.addresses.length === 0) && item.addresses.every(address => officekitNetworkExactKeys(address, ['family', 'address', 'netmask', 'broadcast']) && ['IPv4', 'IPv6'].includes(address.family) && officekitNetworkAddressMatchesFamily(address.address, address.family, true) && (address.netmask === null || (typeof address.netmask === 'string' && address.netmask.length <= 128)) && (address.broadcast === null || (typeof address.broadcast === 'string' && address.broadcast.length <= 128))));
    }
    return false;
}

function officekitNetworkRenderText(parent, text, tag = 'p', className = '') {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    parent.append(element);
    return element;
}

function officekitNetworkStatusLabel(kind, status) {
    const labels = {
        success: 'Records found', nxdomain: 'Domain does not exist', no_records: 'No records found', timed_out: 'Lookup timed out', resolver_error: 'Resolver error',
        reachable: 'Reachable', partial_loss: 'Partial packet loss', no_reply: 'No replies received', incomplete: 'Incomplete ping result', permission_denied: 'macOS denied ping permission',
    };
    if (status === 'timed_out' && kind === 'ping') return 'Ping timed out';
    return labels[status] || 'Check could not be completed';
    globalThis.officekitActiveToolId = tab === 'dictate' ? 'voice_transcription' : null;
}

/** Plain-language reading of a DNS result: { intro, points }, or null when a record type has nothing to explain. */
function officekitDnsExplain(type, result) {
    const records = Array.isArray(result?.records) ? result.records.filter(record => typeof record === 'string') : [];
    const txtKinds = [
        { prefix: 'google-site-verification=', name: 'Google site verification', meaning: 'proves to Google (Search Console, Workspace or another Google service) that you control this domain. It is safe to keep and only matters while that service is in use.' },
        { prefix: 'ms=', name: 'Microsoft verification', meaning: 'proves to Microsoft 365 or Azure that you control this domain.' },
        { prefix: 'facebook-domain-verification=', name: 'Facebook domain verification', meaning: 'proves to Meta that you own this domain, for ads or Business settings.' },
        { prefix: 'apple-domain-verification=', name: 'Apple domain verification', meaning: 'proves to Apple that you own this domain.' },
        { prefix: 'atlassian-domain-verification=', name: 'Atlassian domain verification', meaning: 'proves to Atlassian that you own this domain.' },
        { prefix: 'docusign=', name: 'DocuSign domain verification', meaning: 'proves to DocuSign that you own this domain.' },
        { prefix: 'stripe-verification=', name: 'Stripe domain verification', meaning: 'proves to Stripe that you own this domain.' },
        { prefix: 'amazonses:', name: 'Amazon SES verification', meaning: 'proves to Amazon SES that you own this domain so it can send email for it.' },
        { prefix: 'zoom-domain-verification=', name: 'Zoom domain verification', meaning: 'proves to Zoom that you own this domain.' },
        { prefix: 'openai-domain-verification=', name: 'OpenAI domain verification', meaning: 'proves to OpenAI that you own this domain.' },
        { prefix: 'onetrust-domain-verification=', name: 'OneTrust domain verification', meaning: 'proves to OneTrust that you own this domain.' },
        { prefix: 'globalsign-domain-verification=', name: 'GlobalSign domain verification', meaning: 'proves to GlobalSign that you own this domain, for issuing certificates.' },
    ];
    const spfTerms = record => {
        const points = [];
        for (const term of record.trim().split(/\s+/).slice(1)) {
            const lower = term.toLowerCase();
            const qualifier = /^[+\-~?]/.test(lower) ? lower[0] : '';
            const body = qualifier ? lower.slice(1) : lower;
            if (body.startsWith('include:')) points.push(`${term}: also allows the servers that ${term.slice(term.indexOf(':') + 1)} lists (usually a mail provider).`);
            else if (body.startsWith('ip4:') || body.startsWith('ip6:')) points.push(`${term}: allows this address or range.`);
            else if (body === 'a' || body.startsWith('a:') || body.startsWith('a/')) points.push(`${term}: allows the servers behind the domain's own address.`);
            else if (body === 'mx' || body.startsWith('mx:') || body.startsWith('mx/')) points.push(`${term}: allows the domain's mail servers.`);
            else if (body.startsWith('redirect=')) points.push(`${term}: uses the SPF record of ${term.slice(term.indexOf('=') + 1)} instead.`);
            else if (body === 'all') points.push({ '-': `${term}: everything else is rejected (strict, recommended).`, '~': `${term}: everything else is accepted but marked suspicious (soft fail).`, '?': `${term}: no opinion about other senders (neutral).`, '+': `${term}: anyone may send as this domain. This protects nothing.`, '': `${term}: anyone may send as this domain. This protects nothing.` }[qualifier]);
        }
        return points;
    };
    const dkimReading = keyRecords => {
        const intro = 'DKIM publishes a public key. The sending mail server signs each message, and receivers use this key to check the message was not altered and really came from this domain.';
        if (!keyRecords.length) return { intro, points: ['No DKIM key was found for this selector. Check the selector with your mail provider; common ones are google, selector1, selector2, s1 and default.'] };
        const tags = new Map(keyRecords.join('').split(';').map(part => part.trim()).filter(Boolean).map(part => { const at = part.indexOf('='); return at < 0 ? [part.toLowerCase(), ''] : [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).replace(/\s+/g, '')]; }));
        const points = [];
        if (!tags.has('p')) points.push('The key (p=) is missing, so this record cannot verify any signature.');
        else if (!tags.get('p')) points.push('The key (p=) is empty. This selector has been revoked, so mail signed with it will fail.');
        else points.push(`A public key is published (${tags.get('p').length} characters). Keys of 1024 bits or more are expected, and 2048 bits is recommended.`);
        points.push(tags.has('k') ? `Key type k=${tags.get('k')}.` : 'Key type is not stated, so it defaults to RSA.');
        if ((tags.get('t') || '').split(':').includes('y')) points.push('t=y: the domain is testing DKIM, so receivers should not treat a failure as a reason to reject.');
        if (tags.has('v') && tags.get('v').toUpperCase() !== 'DKIM1') points.push('The version (v=) should be DKIM1.');
        return { intro, points };
    };
    if (type === 'SPF') {
        const intro = 'SPF lists the servers allowed to send email for this domain. Receiving servers check it and may reject or flag mail from anywhere else.';
        if (!records.length) return { intro, points: ['No SPF record was found, so anyone can claim to send email from this domain and receivers have nothing to check.'] };
        const points = [];
        if (records.length > 1) points.push('More than one SPF record was found. Receivers treat that as an error, so keep a single record and merge the rest into it.');
        points.push(...spfTerms(records[0]));
        return { intro, points };
    }
    if (type === 'DKIM') {
        return dkimReading(records);
    }
    if (type === 'TXT') {
        if (!records.length) return null;
        const points = [];
        const spfCount = records.filter(record => /^v=spf1(\s|$)/i.test(record.trim())).length;
        for (const record of records) {
            const text = record.trim();
            const lower = text.toLowerCase();
            const known = txtKinds.find(kind => lower.startsWith(kind.prefix));
            if (/^v=spf1(\s|$)/i.test(text)) {
                points.push(`SPF record: lists the servers allowed to send email for this domain.${spfCount > 1 ? ' There is more than one, which receivers treat as an error.' : ''}`);
                points.push(...spfTerms(text).map(term => `SPF · ${term}`));
            } else if (/^v=dkim1\b/i.test(text)) points.push('DKIM key: the public key receivers use to check signed email.');
            else if (/^v=dmarc1\b/i.test(text)) points.push('DMARC policy: tells receivers what to do with email that fails SPF and DKIM, and where to send reports.');
            else if (known) points.push(`${known.name}: ${known.meaning}`);
            else points.push(`"${text.length > 48 ? `${text.slice(0, 48)}…` : text}": free text. No standard meaning was recognised, so it is probably a note or a check for a service that is not listed here.`);
        }
        return { intro: 'TXT records hold free text that other services read. Here is what each record here is for.', points };
    }
    if (type === 'MX') {
        const mx = (Array.isArray(result?.records) ? result.records : []).filter(record => record && typeof record === 'object' && typeof record.exchange === 'string');
        if (!mx.length) return null;
        const providers = [[/(^|\.)(aspmx\.l\.google\.com|googlemail\.com|google\.com)$/, 'Google Workspace (Gmail)'], [/mail\.protection\.outlook\.com$/, 'Microsoft 365'], [/(^|\.)zoho\.(com|eu|in)$/, 'Zoho Mail'], [/(^|\.)protonmail\.ch$/, 'Proton Mail'], [/(^|\.)messagingengine\.com$/, 'Fastmail'], [/(^|\.)mail\.icloud\.com$/, 'iCloud Mail'], [/(^|\.)mimecast\.com$/, 'Mimecast'], [/(^|\.)mailgun\.org$/, 'Mailgun'], [/(^|\.)improvmx\.com$/, 'ImprovMX forwarding']];
        const points = mx.map((record, index) => {
            const provider = providers.find(([pattern]) => pattern.test(record.exchange.toLowerCase()));
            const role = index === 0 ? 'tried first' : record.preference === mx[index - 1].preference ? 'same priority as the one above, so mail is shared between them' : 'backup, used when the servers above do not answer';
            return `${record.preference} · ${record.exchange}: ${role}${provider ? `. This is ${provider[1]}.` : '.'}`;
        });
        return { intro: 'MX records say which servers receive email for this domain. Senders try the lowest number first and fall back to the higher ones if it is down.', points };
    }
    if (type === 'NS') return records.length ? { intro: 'NS records name the servers that hold this domain\'s DNS records. Every lookup for the domain is ultimately answered by one of them.', points: [] } : null;
    if (type === 'CNAME') return records.length ? { intro: 'A CNAME makes this name an alias of the name shown. Lookups for it are answered with the target\'s records.', points: [] } : null;
    return null;
}
/* DEVELOPER UTILITIES CLIENT START */
function officekitHasValidUnicode(value) {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code >= 0xD800 && code <= 0xDBFF) {
            const next = value.charCodeAt(index + 1);
            if (!(next >= 0xDC00 && next <= 0xDFFF)) return false;
            index += 1;
        } else if (code >= 0xDC00 && code <= 0xDFFF) return false;
    }
    return true;
}

async function officekitProcessDeveloperText(operation, content, fetchImpl = fetch) {
    const operations = new Set(['format_json', 'json_to_yaml', 'yaml_to_json', 'base64_encode', 'base64_decode', 'decode_jwt']);
    if (!operations.has(operation)) throw new Error('Choose a supported developer-tool operation.');
    if (typeof content !== 'string') throw new Error('Enter text to process.');
    if (!officekitHasValidUnicode(content)) throw new Error('Text must contain valid Unicode.');
    const inputBytes = new TextEncoder().encode(content).length;
    if (inputBytes > 1_048_576) throw new Error('Input must not exceed 1 MB UTF-8.');
    if (operation === 'format_json' || operation === 'json_to_yaml') {
        try { JSON.parse(content); }
        catch {
            const error = new Error('This JSON is not valid. Check commas, brackets and quoted property names, then format again.');
            error.jsonSyntax = true;
            error.inputError = true;
            throw error;
        }
    }
    const response = await fetchImpl(officekitApiUrl('/api/devtools/process'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation: operation === 'decode_jwt' ? 'jwt_decode' : operation, content }), cache: 'no-store',
    });
    let data;
    try { data = await response.json(); } catch { throw new Error('OfficeKit returned an invalid developer-tool response.'); }
    if (!response.ok) {
        if (response.status === 422) {
            const messages = {
                yaml_to_json: 'This YAML is not valid. Check indentation and punctuation, then try again.',
                base64_decode: 'Use valid Base64 that decodes to UTF-8 text. Check the characters and padding, then try again.',
                decode_jwt: 'Enter a three-part JWT in header.payload.signature form, then try again.',
            };
            const error = new Error(messages[operation] || 'Check the input and try again.');
            error.inputError = true;
            throw error;
        }
        throw new Error('Input could not be processed locally. Check the selected operation and input.');
    }
    const ownKeys = value => value && typeof value === 'object' && !Array.isArray(value) && Object.prototype.toString.call(value) === '[object Object]';
    if (operation === 'decode_jwt') {
        const keys = ['header', 'payload', 'is_verified', 'notice'];
        if (!ownKeys(data) || Object.keys(data).length !== keys.length || Object.keys(data).some(key => !keys.includes(key)) ||
            !ownKeys(data.header) || !ownKeys(data.payload) || data.is_verified !== false ||
            typeof data.notice !== 'string' || data.notice.length < 1 || data.notice.length > 500) {
            throw new Error('OfficeKit returned an invalid developer-tool response.');
        }
        return data;
    }
    if (!ownKeys(data) || Object.keys(data).length !== 1 || typeof data.result !== 'string' ||
        new TextEncoder().encode(data.result).length > 4_194_304) {
        throw new Error('OfficeKit returned an invalid developer-tool response.');
    }
    return data.result;
}

async function officekitProcessHashes(text, secret, fetchImpl = fetch) {
    if (typeof text !== 'string' || (secret !== undefined && typeof secret !== 'string')) throw new Error('Enter valid text and an optional HMAC key.');
    if (!officekitHasValidUnicode(text) || (secret !== undefined && !officekitHasValidUnicode(secret))) throw new Error('Text and HMAC key must contain valid Unicode.');
    if (new TextEncoder().encode(text).length > 1_048_576) throw new Error('Text must not exceed 1 MB UTF-8.');
    if (secret !== undefined && new TextEncoder().encode(secret).length > 4_096) {
        const error = new Error(`Shorten the HMAC key to 4,096 UTF-8 bytes or fewer, then try again. Current key: ${new TextEncoder().encode(secret).length.toLocaleString()} bytes.`);
        error.validationField = 'developer-tools-secret';
        error.validationGuidance = 'developer-tools-secret-error';
        throw error;
    }
    const body = { text };
    if (secret !== undefined && secret.length > 0) body.secret = secret;
    const response = await fetchImpl(officekitApiUrl('/api/crypto/hashes'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store',
    });
    let data;
    try { data = await response.json(); } catch { throw new Error('OfficeKit returned an invalid hash response.'); }
    if (!response.ok) throw new Error('Hash calculation failed. Check the text and HMAC key length.');
    const expected = ['md5', 'sha1', 'sha256', 'sha512', 'crc32'];
    const validHex = (value, size) => typeof value === 'string' && value.length === size && /^[0-9a-f]+$/.test(value);
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.prototype.toString.call(data) !== '[object Object]' ||
        Object.keys(data).some(key => ![...expected, 'hmac_sha256'].includes(key)) ||
        expected.some(key => !validHex(data[key], { md5: 32, sha1: 40, sha256: 64, sha512: 128, crc32: 8 }[key])) ||
        (Object.hasOwn(data, 'hmac_sha256') && !validHex(data.hmac_sha256, 64)) ||
        ((secret !== undefined && secret.length > 0) !== Object.hasOwn(data, 'hmac_sha256'))) {
        throw new Error('OfficeKit returned an invalid hash response.');
    }
    return data;
}
// Compare › Text: a changed line as [text, changed] pieces, from the spans the API sends with the row (1.0.190
// spanNodes). Spans count code points, so an emoji is never cut in half; a span that overlaps, runs backwards or is
// not a pair of whole numbers marks nothing it should not. The pieces put together are always the line.
function officekitDiffPieces(text, spans) {
    const line = String(text ?? '');
    if (!Array.isArray(spans) || spans.length === 0) return line ? [[line, false]] : [];
    const chars = Array.from(line), out = [];
    let cursor = 0;
    for (const span of spans) {
        if (!span || !Number.isInteger(span.start) || !Number.isInteger(span.end)) continue;
        const start = Math.max(cursor, Math.min(span.start, chars.length));
        const end = Math.max(start, Math.min(span.end, chars.length));
        if (start > cursor) out.push([chars.slice(cursor, start).join(''), false]);
        if (end > start) out.push([chars.slice(start, end).join(''), true]);
        cursor = end;
    }
    if (cursor < chars.length) out.push([chars.slice(cursor).join(''), false]);
    return out;
}
  window.OfficeKitDeveloper = Object.freeze({
    diffPieces: officekitDiffPieces,
    hasValidUnicode: officekitHasValidUnicode, process: officekitProcessDeveloperText, hashes: officekitProcessHashes,
    validIp: officekitNetworkValidIp, validRequest: officekitNetworkValidRequest, validResponse: officekitValidateNetworkResponse,
    request: officekitNetworkRequest, queryDns: officekitNetworkQueryDns, statusLabel: officekitNetworkStatusLabel, explain: officekitDnsExplain,
    RECORD_TYPES: OFFICEKIT_DNS_RECORD_TYPES,
  });
})(window);
