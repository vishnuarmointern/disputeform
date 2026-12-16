/* Armodilo dispute core: turn a parsed commercial invoice (from ci-core.js) into the values for
   the FedEx Ground "Clearance Charges Dispute Notification Form", and write those values onto
   FedEx's own PDF (fedex-ground-dispute-form.pdf) with pdf-lib.
   The form's "Explanation of dispute" text is fixed: it is printed on the PDF and never changed.
   All positions are in PDF points measured from the form (Letter, 612 x 792, origin bottom-left). */
(function (root) {
  // ---------- defaults (change these to change what a new form starts with) ----------
  const DEFAULTS = {
    relationship: 'consignee',   // the contact is the recipient
    reasons: ['classification']
  };
  // the HS codes in the form's fixed explanation (used only for the warnings)
  const DISPUTED_HS = ['9403.20.0050', '9403.70.8020'], CORRECT_HS = ['8473.30.5100'];

  // ---------- form layout ----------
  const LEFT = 14.4, RIGHT = 266.4, SIZE = 10;
  const CONTACT = [   // [key, label as printed, baseline y]
    ['name', 'Name', 638.4], ['company', 'Company Name', 626.9], ['street', 'Street Address', 615.4],
    ['city', 'City, State, Zip', 603.9], ['phone', 'Phone #', 592.4], ['email', 'Fax # or E-mail Address', 580.9],
    ['extra', '', 569.4]];
  const CONTACT_END = 214;   // values may run a little past the underlines (which end near 202); billing starts at 266
  const VALUE_SIZE = 9, MIN_SIZE = 7;   // filled-in values: one size per column, never below MIN_SIZE unless it can't fit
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
  const SIG_AREA = { x: 82, w: 140, h: 24, cy: 207 };   // where a signature may go (see fillPdf)
  const INK = [0.05, 0.16, 0.72];   // blue, like the filled-in text on FedEx's sample form

  // ---------- reading the invoice ----------
  const isRule = l => /^[-_]{5,}$/.test(l.text.replace(/\s/g, ''));
  const rule = () => ({ top: 0, words: [{ x: 14, text: '----------' }], text: '----------' });
  /* ci-core.js finds each section by the dashed lines between them. FedEx's .txt files have them as
     text, but in some PDFs (like the Armodilo-format invoice) they are drawn as graphics, so they
     aren't in the text at all. Then this puts them back where the sections start.
     It also drops the "Metal Content" page, which isn't part of the invoice itself. */
  function prepareLines(lines) {
    const mc = lines.findIndex(l => /^Metal Content\b/.test(l.text));
    if (mc > 0) lines = lines.slice(0, mc);
    if (lines.some(isRule)) return lines;
    const out = [];
    lines.forEach(l => {
      if (/^(Broker:|Part Nbr:|Total Shipment)/.test(l.text) || (/^Shipper:/.test(l.text) && out.length)) out.push(rule());
      out.push(l);
    });
    return out;
  }
  /* The right-hand column of the block that starts with `startRe` ("Broker:" -> the Importer,
     "Shipper:" -> the Consignee), read into contact fields. Handles both layouts:
       FedEx .txt/PDF:  name / company / street / CITY / "AL 35216 US (205) 822-1670" / "ID/EIN: ..."
       Armodilo PDF:    name / company / street / "Paris, 75005 FR" / "+33 ..." and a centred
                        "ID/EIN: n/a  someone@example.com  +33 ..." line under the block. */
  function partyFrom(lines, startRe) {
    const s = lines.findIndex(l => startRe.test(l.text));
    if (s < 0) return null;
    let e = s + 1; while (e < lines.length && !isRule(lines[e])) e++;
    const rows = [];
    let idLine = '';
    lines.slice(s + 1, e).forEach(l => {
      const right = l.words.filter(w => w.x >= 260).map(w => w.text).join(' ').trim();
      if (/^ID\/EIN:/i.test(right)) idLine = right;                                          // in the right column
      else if (/^ID\/EIN:/i.test(l.text) && l.words[0].x > 150) idLine = l.text;               // centred under the block
      else if (right) rows.push(right);
    });
    let email = '', phone = '', id = '';
    if (idLine) {
      let t = idLine.replace(/^ID\/EIN:\s*/i, '');
      const em = t.match(/[^\s@]+@[^\s@]+\.[^\s@]+/); if (em) { email = em[0]; t = t.replace(em[0], ' '); }
      const ph = t.match(/\+?\(?\d[\d\s().-]{6,}\d/); if (ph) { phone = ph[0].trim(); t = t.replace(ph[0], ' '); }
      id = t.trim();
    }
    let cityState = '';
    const last = rows[rows.length - 1] || '';
    const us = last.match(/^([A-Z]{2})\s+(\S+)\s+([A-Z]{2})\s*(.*)$/);                       // "AL 35216 US (205) 822-1670"
    if (us && rows.length > 1) {
      rows.pop();
      const zip = /^\d{9}$/.test(us[2]) ? us[2].slice(0, 5) + '-' + us[2].slice(5) : us[2];
      cityState = `${rows.pop()}, ${us[1]} ${zip}`;
      if (us[3] !== 'US') cityState += ' ' + us[3];
      phone = phone || us[4].trim();
    } else {
      if (/^\+?\(?\d[\d\s().-]{6,}\d$/.test(last)) { const p = rows.pop(); phone = phone || p; }   // a phone line on its own
      cityState = rows.length > 1 ? rows.pop() : '';
    }
    if (!rows.length && !cityState) return null;
    return { name: rows[0] || '', company: rows[1] || '', street: rows.slice(2).join(', '), city: cityState, phone, email, id };
  }

  /* Values for every field on the form, from the parsed invoice. Anything unknown is left blank.
     Contact information is the recipient: the Importer on the invoice, or the Consignee if there's no importer. */
  function fromInvoice(d, lines, fileName, CI) {
    const imp = lines && partyFrom(lines, /^Broker:/), con = lines && partyFrom(lines, /^Shipper:/);
    const p = imp || con || {};
    const contact = { name: p.name || '', company: p.company || '', street: p.street || '', city: p.city || '',
      phone: p.phone || (con && con.phone) || '', email: p.email || '', extra: '' };
    const fromName = CI.aciFromName(fileName);
    const items = (d.items || []).filter(it => it.part || it.desc);
    return {
      contact,
      billing: {
        company: contact.company || (d.importer && d.importer.company) || (d.consignee && d.consignee.company) || '',
        account: '', invoice: '', shipment: '',
        tracking: (d.tracking && d.tracking[0]) || d.awb || fromName || '',
        ship_date: d.export_date || '', entry: ''
      },
      relationship: DEFAULTS.relationship,
      reasons: DEFAULTS.reasons.slice(), other: '',
      invoice_hs: [...new Set(items.map(it => it.hs).filter(Boolean))], all_tracking: d.tracking || [], items,
      date: today()
    };
  }
  function blank() {
    return fromInvoice({ items: [] }, null, '', { aciFromName: () => '' });
  }
  function today() { const t = new Date(); return `${t.getMonth() + 1}/${t.getDate()}/${t.getFullYear()}`; }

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
    const inv = f.invoice_hs || [], bad = inv.filter(h => DISPUTED_HS.includes(h));
    if (bad.length) w.push(`The commercial invoice itself declares ${bad.join(', ')}, the code the form disputes. FedEx may say it used the code on the invoice.`);
    else if (inv.length && !inv.some(h => CORRECT_HS.includes(h))) w.push(`The invoice declares ${inv.join(', ')}, not ${CORRECT_HS.join(', ')} as the form says.`);
    return w;
  }

  // ---------- writing onto FedEx's PDF ----------
  // Helvetica (WinAnsi) can't draw every character: swap the common ones, drop the rest
  function clean(s) {
    return String(s == null ? '' : s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
      .replace(/\t/g, ' ').replace(/[^\x20-\x7e -ÿ…€•]/g, '');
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
    // too long even at the smallest normal size: print it tiny and say so
    const squeeze = (val, x, y, end, name) => { text(val, x, y + 1.5, fitLine(font, clean(val), end - x, 4).size); overflow.push(name); };

    // 1. clear the placeholders FedEx's form came with (the explanation text is left as it is)
    const bc = RIGHT + font.widthOfTextAtSize(BILLING[0][1], SIZE);
    cover(bc - 0.5, 636, BILLING_END - bc, 11.5);                       // "Enter Company Information"
    // put back an underline like the other billing lines (they end near x 476)
    page.drawText('_'.repeat(Math.floor((476 - bc) / font.widthOfTextAtSize('_', SIZE))), { x: bc, y: 638.4, size: SIZE, font, color: black });
    cover(12, 451.5, 210, 11.5);                                       // red "_X_Classification": ticked below like the others
    page.drawText('__Classification (Harmonized Tariff Code)', { x: LEFT, y: 454.4, size: SIZE, font, color: black });

    // 2. contact (left) and billing (right) columns
    /* Each column's values start at one shared x, a clear gap after the longest label, and are all
       printed at one size (the largest that lets every value fit), so the block reads as an even table. */
    const column = (rows, values, left, end, gap) => {
      const x = left + Math.max(...rows.map(r => font.widthOfTextAtSize(r[1], SIZE))) + gap;
      let size = VALUE_SIZE;
      rows.forEach(([k]) => { const v = clean(values[k]).trim(); if (v) size = Math.min(size, Math.max(MIN_SIZE, fitLine(font, v, end - x, MIN_SIZE).size)); });
      return { x, size };
    };
    const put = (val, x, y, end, size, name) => {
      val = clean(val).trim(); if (!val) return;
      if (font.widthOfTextAtSize(val, size) <= end - x) return text(val, x, y + 1.5, size);
      squeeze(val, x, y, end, name);   // too long even at the smallest size: shrink just this one
    };
    const lined = CONTACT.filter(([k]) => k !== 'email' && k !== 'extra');
    const cc = column(lined, f.contact, LEFT, CONTACT_END, 6);
    lined.forEach(([k, label, y]) => put(f.contact[k], cc.x, y, CONTACT_END, cc.size, 'Contact ' + label));
    // the fax/e-mail label is too long to share the column: a fax number goes after it, an e-mail
    // address on the spare line below, lined up with the values above (after the label if that line is taken)
    const email = clean(f.contact.email).trim(), extra = clean(f.contact.extra).trim();
    const ex = LEFT + font.widthOfTextAtSize(CONTACT[5][1], SIZE) + 6;
    if (email && (extra || (!email.includes('@') && font.widthOfTextAtSize(email, cc.size) <= CONTACT_END - ex))) put(email, ex, 580.9, CONTACT_END, cc.size, 'Contact e-mail');
    else if (email) put(email, cc.x, 569.4, CONTACT_END, cc.size, 'Contact e-mail');
    if (extra) put(extra, cc.x, 569.4, CONTACT_END, cc.size, 'Contact extra line');
    const bcol = column(BILLING, f.billing, RIGHT, BILLING_END, 3);
    BILLING.forEach(([k, label, y]) => put(f.billing[k], bcol.x, y, BILLING_END, bcol.size, 'Billing ' + label.replace(/[.…:\s]+$/, '')));

    // 3. ticks: a bold X centred on the underscores
    const u = font.widthOfTextAtSize('_', SIZE), xw = bold.widthOfTextAtSize('X', SIZE);
    if (RELATIONSHIP[f.relationship]) { const [x, y] = RELATIONSHIP[f.relationship]; text('X', x + 1.5 * u - xw / 2, y + 1, SIZE, bold); }
    REASONS.forEach(([k, , x, y]) => { if (f.reasons.includes(k)) text('X', x + u - xw / 2, y + 1, SIZE, bold); });
    if (f.reasons.includes('other') && clean(f.other).trim()) {
      const x = RIGHT + font.widthOfTextAtSize('__Other', SIZE) + 4;
      if (!field(': ' + f.other, x, 419.9 - 1.5, BILLING_END)) squeeze(': ' + f.other, x, 419.9 - 1.5, BILLING_END, 'Other');
    }

    // 4. signature and date
    // sigB64: the PNG the user chose in the signing prompt (drawn, typed or the unlocked saved one)
    if (sigB64) {
      const img = await doc.embedPng(Uint8Array.from(atob(sigB64), c => c.charCodeAt(0)));
      // measured on FedEx's form: the signature underline runs x 78.8-223.5 at y 203.4, "Date" starts
      // at x 234.8, the explanation box's bottom line is at y ~220.5 and the next box's top at ~190.
      // So any signature, whatever its shape, is scaled into x 82-222 and y 195-219 (centred at
      // y 207, just above the line) and can't touch the boxes above or below.
      const S = SIG_AREA, k = Math.min(S.h / img.height, S.w / img.width, 1), w = img.width * k, h = img.height * k;
      // multiply so a white background doesn't hide the line it overlaps
      page.drawImage(img, { x: S.x, y: S.cy - h / 2, width: w, height: h, blendMode: PDFLib.BlendMode.Multiply });
    }
    text(f.date, 268, 206.3);

    return { bytes: await doc.save(), overflow };
  }

  const api = { DEFAULTS, REASONS, prepareLines, fromInvoice, blank, warnings, fillPdf, today, clean };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ArmodiloDispute = api;
})(typeof window !== 'undefined' ? window : globalThis);
