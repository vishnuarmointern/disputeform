/* Armodilo dispute core: turn a parsed FedEx commercial invoice (from ci-core.js) into the
   values for the FedEx Ground "Clearance Charges Dispute Notification Form", and write those
   values onto FedEx's own PDF (fedex-ground-dispute-form.pdf) with pdf-lib.
   All positions are in PDF points measured from the form (Letter, 612 x 792, origin bottom-left). */
(function (root) {
  // ---------- defaults (change these to change what a new form starts with) ----------
  const DEFAULTS = {
    relationship: 'shipper',
    reasons: ['classification'],
    disputed_hs: '9403.20.0050 / 9403.70.8020',
    correct_hs: '8473.30.5100',
    why: 'as they are used solely to house Tablet PCs such as Ipad, Samsung and Microsoft tablets.',
    products: 'Tablet Display Stands',
    // contact details when there's no invoice to read them from (a blank form)
    contact: { company: 'Armodilo Display Solutions', street: '350 Shirley Ave, Unit 5', city: 'Kitchener, ON N2B 2E1', phone: '(519) 206-5000', email: 'shipping@armodilo.com' }
  };

  // ---------- form layout ----------
  const LEFT = 14.4, RIGHT = 266.4, SIZE = 10;
  const CONTACT = [   // [key, label as printed, baseline y]
    ['name', 'Name', 638.4], ['company', 'Company Name', 626.9], ['street', 'Street Address', 615.4],
    ['city', 'City, State, Zip', 603.9], ['phone', 'Phone #', 592.4], ['email', 'Fax # or E-mail Address', 580.9],
    ['extra', '', 569.4]];
  const CONTACT_END = 202;   // right end of the left-hand underlines
  const BILLING = [
    ['company', 'Company Name…: ', 638.4], ['account', 'FedEx Account #..: ', 626.9], ['invoice', 'FedEx Invoice #...: ', 615.4],
    ['shipment', 'Shipment Number: ', 603.9], ['tracking', 'Tracking ID #........: ', 592.4], ['ship_date', 'Ship Date………..: ', 580.9],
    ['entry', 'Entry #.................: ', 569.4]];
  const BILLING_END = 596;
  const RELATIONSHIP = { shipper: [198, 511.9], consignee: [279.6, 511.9], third: [408, 511.9] };   // "___" (3 underscores)
  const REASONS = [   // [key, label, x, y]  each starts with "__" (2 underscores)
    ['aircraft', 'Aircraft Parts', LEFT, 477.4], ['personal', 'Personal / Gift / Religious Item(s)', LEFT, 465.9],
    ['classification', 'Classification (Harmonized Tariff Code)', LEFT, 454.4], ['currency', 'Currency Conversion Error', LEFT, 442.9],
    ['declared', 'Declared Value Error', LEFT, 431.4], ['gsp', 'GSP Eligible', LEFT, 419.9], ['mpf', 'MPF (Merchandise Processing Fee)', LEFT, 408.4],
    ['nafta', 'NAFTA', RIGHT, 477.4], ['antiques', 'Antiques/Artwork', RIGHT, 465.9], ['samples', 'Samples', RIGHT, 454.4],
    ['vat', 'VAT (Value Added Tax)', RIGHT, 442.9], ['warranty', 'Warranty / Repair / Return Shipment', RIGHT, 431.4], ['other', 'Other', RIGHT, 419.9]];
  // explanation areas: first baseline sits at top - size; text must stay above bottom
  const WRONG_BOX = { x: LEFT, top: 302.4, bottom: 277.5, width: 578 };
  const SHOULD_BOX = { x: LEFT, top: 256.5, bottom: 226.5, width: 578 };   // stops above the signature
  const INK = [0.05, 0.16, 0.72];   // blue, like the filled-in text on FedEx's sample form

  // ---------- reading the invoice ----------
  const isRule = l => /^[-_]{5,}$/.test(l.text.replace(/\s/g, ''));
  // same address reading as ci-core.js (which doesn't export it)
  function parseAddress(lines) {
    lines = lines.filter(Boolean);
    let id = '';
    if (lines.length && lines[lines.length - 1].startsWith('ID/EIN:')) id = lines.pop().slice(7).trim();
    let state = '', zip = '', country = '', phone = '';
    const m = lines.length ? lines[lines.length - 1].match(/^([A-Z]{2})\s+(\S+)\s+([A-Z]{2})\s*(.*)$/) : null;
    if (m) { state = m[1]; zip = /^\d{9}$/.test(m[2]) ? m[2].slice(0, 5) + '-' + m[2].slice(5) : m[2]; country = m[3]; phone = m[4].trim(); lines.pop(); }
    const city = lines.length ? lines.pop() : '';
    return { name: lines[0] || '', company: lines[1] || '', street: lines.slice(2), city, state, zip, country, phone, id };
  }
  // the shipper is the left column of the "Shipper:" block (ci-core.js only keeps the consignee on the right)
  function shipperFrom(lines) {
    const s = lines.findIndex(l => /^Shipper:/.test(l.text));
    if (s < 0) return null;
    let e = s + 1; while (e < lines.length && !isRule(lines[e])) e++;
    const left = lines.slice(s + 1, e).map(l => l.words.filter(w => w.x < 260).map(w => w.text).join(' ').trim());
    return parseAddress(left);
  }
  // Canadian postal code "N2B2E1" -> "N2B 2E1"
  const postal = z => /^[A-Z]\d[A-Z]\d[A-Z]\d$/i.test(z || '') ? z.slice(0, 3) + ' ' + z.slice(3) : (z || '');
  const title = s => String(s || '').toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase());
  const cityLine = a => [title(a.city), [a.state, postal(a.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');

  // "Wall Mount Tablet Display Stand" -> "Wall Mount Tablet Display Stands" (the sentence is "The ... were classified")
  function productWords(items) {
    const plural = it => { const d = String(it.desc || '').trim(); return !d ? '' : (/s$/i.test(d) ? d : d + 's'); };
    const names = [...new Set(items.map(plural).filter(Boolean))];
    if (!names.length) return DEFAULTS.products;
    return names.length === 1 ? names[0] : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  /* Values for every field on the form, from the parsed invoice. `saved` = the person's remembered
     contact details (name, company, ..., account). Anything unknown is left blank. */
  function fromInvoice(d, lines, fileName, CI, saved = {}) {
    const sh = lines && shipperFrom(lines);
    const contact = sh ? {
      name: '', company: title(sh.company), street: (sh.street || []).filter(Boolean).map(title).join(', '),
      city: cityLine(sh), phone: sh.phone || '', email: /@/.test(sh.name || '') ? String(sh.name).toLowerCase() : '', extra: ''
    } : Object.assign({ name: '', extra: '' }, DEFAULTS.contact);
    // remembered details win over what the invoice says
    ['name', 'company', 'street', 'city', 'phone', 'email', 'extra'].forEach(k => { if (saved[k]) contact[k] = saved[k]; });
    const fromName = CI.aciFromName(fileName);
    const items = (d.items || []).filter(it => it.part || it.desc);
    const hs = [...new Set(items.map(it => it.hs).filter(Boolean))];
    return {
      contact,
      billing: {
        company: (d.importer && d.importer.company) || (d.consignee && d.consignee.company) || '',
        account: saved.account || '', invoice: '', shipment: '',
        tracking: (d.tracking && d.tracking[0]) || d.awb || fromName || '',
        ship_date: d.export_date || '', entry: ''
      },
      relationship: DEFAULTS.relationship,
      reasons: DEFAULTS.reasons.slice(), other: '',
      products: items.length ? productWords(items) : DEFAULTS.products,
      disputed_hs: DEFAULTS.disputed_hs, correct_hs: DEFAULTS.correct_hs, why: DEFAULTS.why,
      invoice_hs: hs, all_tracking: d.tracking || [], items,
      wrong: '', should: '', wrong_edited: false, should_edited: false,
      sign: true, date: today()
    };
  }
  function blank(saved = {}) {
    return fromInvoice({ items: [] }, null, '', { aciFromName: () => '' }, saved);
  }
  function today() { const t = new Date(); return `${t.getMonth() + 1}/${t.getDate()}/${t.getFullYear()}`; }

  // the two explanation sentences, from the structured fields
  function explain(f) {
    const p = (f.products || '').trim() || 'items';
    return {
      wrong: `The ${p} were classified under HS Code ${(f.disputed_hs || '').trim()}`,
      should: `These items should be designated under HS Code ${(f.correct_hs || '').trim()} ${(f.why || '').trim()}`.trim()
    };
  }

  // things worth a second look before sending
  function warnings(f) {
    const w = [], b = f.billing;
    if (!f.contact.name.trim()) w.push('Contact name is empty.');
    if (!String(b.account || '').trim()) w.push('FedEx Account # is empty.');
    [['invoice', 'FedEx Invoice #'], ['entry', 'Entry #']].forEach(([k, n]) => {
      if (!String(b[k] || '').trim()) w.push(`${n} is empty. It is on the FedEx duty/tax bill, not the commercial invoice.`);
    });
    if (!String(b.tracking || '').trim()) w.push('Tracking ID # is empty.');
    if ((f.all_tracking || []).length > 1) w.push(`The invoice lists ${f.all_tracking.length} tracking numbers. FedEx wants one form per Air Waybill Number, so make one form for each.`);
    if (!f.relationship) w.push('No relationship to the shipment is ticked.');
    if (!f.reasons.length) w.push('No reason for the dispute is ticked. FedEx requires at least one.');
    if (f.reasons.includes('other') && !String(f.other || '').trim()) w.push('“Other” is ticked but has no description.');
    if (f.reasons.includes('classification')) {
      const dis = String(f.disputed_hs || '').match(/\d{4}\.\d{2}(?:\.\d{2,4})?/g) || [];
      const bad = (f.invoice_hs || []).filter(h => dis.includes(h));
      if (bad.length) w.push(`The commercial invoice itself declares ${bad.join(', ')}, the code being disputed. FedEx may say it used the code on the invoice.`);
      const cor = String(f.correct_hs || '').match(/\d{4}\.\d{2}(?:\.\d{2,4})?/g) || [];
      if (f.invoice_hs && f.invoice_hs.length && cor.length && !f.invoice_hs.some(h => cor.includes(h)))
        w.push(`The invoice declares ${f.invoice_hs.join(', ')}, not ${cor.join(', ')}.`);
    }
    return w;
  }

  // ---------- writing onto FedEx's PDF ----------
  // Helvetica (WinAnsi) can't draw every character: swap the common ones, drop the rest
  function clean(s) {
    return String(s == null ? '' : s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
      .replace(/\t/g, ' ').replace(/[^\x20-\x7e -ÿ…€•]/g, '');
  }
  function wrap(font, text, size, width) {
    const out = [];
    String(text).split(/\n/).forEach(par => {
      let line = '';
      par.split(/\s+/).filter(Boolean).forEach(word => {
        const t = line ? line + ' ' + word : word;
        if (font.widthOfTextAtSize(t, size) <= width || !line) line = t; else { out.push(line); line = word; }
      });
      out.push(line);
    });
    return out;
  }
  // largest size from 10 down to 6.5 at which the paragraph fits the box
  function fitBox(font, text, box) {
    for (let s = SIZE; s >= 6.5; s -= 0.5) {
      const lh = s * 1.15, lines = wrap(font, text, s, box.width);
      if (box.top - s - (lines.length - 1) * lh - s * 0.25 >= box.bottom) return { size: s, lh, lines, fits: true };
    }
    const s = 6.5; return { size: s, lh: s * 1.15, lines: wrap(font, text, s, box.width), fits: false };
  }
  function fitLine(font, text, width, min = 6.5) {
    let s = SIZE; while (s > min && font.widthOfTextAtSize(text, s) > width) s -= 0.25;
    return { size: s, fits: font.widthOfTextAtSize(text, s) <= width };
  }

  /* Returns { bytes, overflow } where overflow lists fields that had to be shrunk past the minimum. */
  async function fillPdf(PDFLib, template, f, sigB64) {
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const doc = await PDFDocument.load(template);
    const page = doc.getPages()[0];
    const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(...INK), white = rgb(1, 1, 1), black = rgb(0, 0, 0);
    const overflow = [];
    const text = (t, x, y, size = SIZE, fnt = font, color = ink) => { t = clean(t); if (t) page.drawText(t, { x, y, size, font: fnt, color }); };
    const cover = (x, y, w, h) => page.drawRectangle({ x, y, width: w, height: h, color: white });
    const field = (val, x, y, end, min = 6.5) => {
      val = clean(val).trim(); if (!val) return true;
      const fit = fitLine(font, val, end - x, min);
      if (!fit.fits) return false;
      text(val, x, y + 1.5, fit.size); return true;
    };

    // 1. clear the sample text FedEx's form came with
    const bc = RIGHT + font.widthOfTextAtSize(BILLING[0][1], SIZE);
    cover(bc - 0.5, 636, BILLING_END - bc, 11.5);                       // "Enter Company Information"
    // put back an underline like the other billing lines (they end near x 476)
    page.drawText('_'.repeat(Math.floor((476 - bc) / font.widthOfTextAtSize('_', SIZE))), { x: bc, y: 638.4, size: SIZE, font, color: black });
    cover(12, 451.5, 210, 11.5);                                       // red "_X_Classification" line
    page.drawText('__Classification (Harmonized Tariff Code)', { x: LEFT, y: 454.4, size: SIZE, font, color: black });
    // (the box's side lines are at about x 10 and x 602, so the covers stay between them)
    cover(12, 288.5, 586, 14);                                         // sample "what is wrong" text
    cover(12, 228, 586, 29.5);                                         // sample "what should it reflect" text

    // 2. contact (left) and billing (right) columns
    let extraUsed = !!clean(f.contact.extra).trim();
    CONTACT.forEach(([k, label, y]) => {
      const x = LEFT + font.widthOfTextAtSize(label, SIZE) + (label ? 1 : 0);
      // a long e-mail address that would print small after its label goes on the spare line below, if it's free
      if (k === 'email' && !extraUsed) {
        if (field(f.contact[k], x, y, CONTACT_END, 8.5)) return;                      // fits at a readable size
        if (field(f.contact[k], LEFT, 569.4, CONTACT_END)) { extraUsed = true; return; }
      }
      if (field(f.contact[k], x, y, CONTACT_END)) return;
      const fit = fitLine(font, clean(f.contact[k]), CONTACT_END - x, 4); text(f.contact[k], x, y + 1.5, fit.size); overflow.push('Contact ' + (label || 'extra line'));
    });
    BILLING.forEach(([k, label, y]) => {
      const x = RIGHT + font.widthOfTextAtSize(label, SIZE) + 1;
      if (!field(f.billing[k], x, y, BILLING_END, k)) {
        const fit = fitLine(font, clean(f.billing[k]), BILLING_END - x, 4); text(f.billing[k], x, y + 1.5, fit.size); overflow.push('Billing ' + label.replace(/[.…:\s]+$/, ''));
      }
    });

    // 3. ticks: a bold X centred on the underscores
    const u = font.widthOfTextAtSize('_', SIZE), xw = bold.widthOfTextAtSize('X', SIZE);
    if (RELATIONSHIP[f.relationship]) { const [x, y] = RELATIONSHIP[f.relationship]; text('X', x + 1.5 * u - xw / 2, y + 1, SIZE, bold); }
    REASONS.forEach(([k, , x, y]) => { if (f.reasons.includes(k)) text('X', x + u - xw / 2, y + 1, SIZE, bold); });
    if (f.reasons.includes('other') && clean(f.other).trim()) {
      const x = RIGHT + font.widthOfTextAtSize('__Other', SIZE) + 4, fit = fitLine(font, ': ' + clean(f.other), BILLING_END - x, 6);
      text(': ' + f.other, x, 419.9, fit.size);
    }

    // 4. explanation
    const ex = explain(f);
    [[f.wrong_edited ? f.wrong : ex.wrong, WRONG_BOX, 'What is wrong with the entry'], [f.should_edited ? f.should : ex.should, SHOULD_BOX, 'What the entry should reflect']].forEach(([t, box, name]) => {
      const fit = fitBox(font, clean(t), box);
      if (!fit.fits) overflow.push(name);
      fit.lines.forEach((ln, i) => text(ln, box.x, box.top - fit.size - i * fit.lh, fit.size));
    });

    // 5. signature and date
    if (f.sign && sigB64) {
      const img = await doc.embedPng(Uint8Array.from(atob(sigB64), c => c.charCodeAt(0)));
      // multiply: the image's white background doesn't hide the box line it overlaps
      const h = 26, w = img.width * h / img.height;
      page.drawImage(img, { x: 84, y: 199.5, width: w, height: h, blendMode: PDFLib.BlendMode.Multiply });
    }
    text(f.date, 268, 206.3);

    return { bytes: await doc.save(), overflow };
  }

  const api = { DEFAULTS, REASONS, fromInvoice, blank, explain, warnings, fillPdf, today, clean };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ArmodiloDispute = api;
})(typeof window !== 'undefined' ? window : globalThis);
