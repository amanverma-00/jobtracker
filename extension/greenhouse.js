// Injected into a single hosted job page. Never read the application form.
export async function extractGreenhouseJob(expected, metadata = {}) {
  const match = location.pathname.match(/^\/([a-z0-9_-]+)\/jobs\/(\d{1,20})\/?$/i);
  const fail = captureError => ({ captureError });
  if (location.origin === 'https://my.greenhouse.io') {
    const visible = node => node.getClientRects().length && !node.closest('form,footer,nav,[hidden],[aria-hidden="true"]');
    const bodySelector = '.job__description,[data-testid*="job-description"],[itemprop="description"],.job-description,.prose,[class*="jobDescription"],[class*="job-description"]';
    const headingSelector = 'h1,h2,h3,h4,[role="heading"]';
    const bodies = [...document.querySelectorAll(bodySelector)].filter(visible);
    const labels = [...document.querySelectorAll(headingSelector)].filter(n => visible(n) &&
      /^(?:job description|about the (?:job|role|position)|description):?$/i.test(n.innerText.trim()));
    for (const label of labels) {
      const section = label.nextElementSibling || label.parentElement.nextElementSibling;
      if (section && visible(section) && section.matches('div,section,article,p')) bodies.push(section);
    }
    const panels = new Map();
    // MyGreenhouse can render the employer's text directly below the fit banner.
    const applyLinks = [...document.querySelectorAll('a[href*="/jobs/"]')].filter(a =>
      visible(a) && /^apply\b/i.test(a.innerText.trim() || a.getAttribute('aria-label') || ''));
    if (applyLinks.length === 1) {
      const apply = applyLinks[0];
      for (let panel = apply.parentElement; panel && panel !== document.body; panel = panel.parentElement) {
        if (panel.querySelector('form,input,textarea,[data-testid*="search-results"]')) break;
        const content = panel.innerText;
        const start = content.search(/\bjob title\s*:/i);
        if (start < 0) continue;
        const description = content.slice(start).split(/\n\s*(?:report (?:this )?job|similar jobs|apply(?: now)?|create job alert)\s*$/im)[0].trim();
        const title = description.match(/^job title\s*:\s*([^\n]+)/i)?.[1].trim();
        if (!title || !description.includes('\n')) continue;
        const header = content.slice(0, start).split(/\bPosted\s*·/i)[0]
          .replace(/create job alert/ig, '').split(/\n/).map(s => s.trim()).filter(Boolean);
        const index = header.findIndex(line => line.toLowerCase() === title.toLowerCase());
        if (index < 0) continue;
        const info = header.slice(index + 1).filter(line => !/^(?:apply|create job alert|posted|your fit|analyze my fit)\b/i.test(line));
        const badge = info.slice(1).join(' ').match(/^(remote|hybrid|in person|on-site)\s*(.*)$/i);
        const mode = badge?.[1];
        const experience = description.match(/^experience\s*:\s*([^\n]+)/im)?.[0];
        const location = badge?.[2] || description.match(/^location\s*:\s*([^\n]+)/im)?.[1] || '';
        panels.set(panel, { apply, description, jobTitle: title, company: info[0], location,
          details: [mode, experience].filter(Boolean).join(' · ') });
        break;
      }
    }
    for (const body of bodies) {
      if (body.querySelector('form,input,textarea') || !body.innerText.trim()) continue;
      for (let panel = body.parentElement; panel && panel !== document.body; panel = panel.parentElement) {
        if (panel.matches('main,[role="main"]') || panel.querySelector('[role="listbox"],[data-testid*="search-results"]')) break;
        const title = [...panel.querySelectorAll('[data-testid="job-title"],' + headingSelector)].find(n =>
          visible(n) && !labels.includes(n) && !body.contains(n) && (n.compareDocumentPosition(body) & 4) &&
          !/^(?:job details|search jobs|jobs|job search|search results)$/i.test(n.innerText.trim()));
        if (!title) continue;
        if (panel.querySelector('a[href*="greenhouse.io/"],iframe[src*="greenhouse.io/"]')) {
          if (!panels.has(panel)) panels.set(panel, { body, title });
          break;
        }
        if (panel.matches('dialog,[role="dialog"],article,aside,[data-testid="job-panel"]')) break;
      }
    }
    const candidates = new Map();
    for (const [panel, entry] of panels) {
      const find = selector => [...panel.querySelectorAll(selector)].find(visible);
      const text = selector => find(selector)?.innerText.trim() || '';
      const body = entry.body;
      const title = entry.jobTitle || text('[data-testid="job-title"],.job__title h1') || entry.title.innerText.trim();
      if (!title || /^(job details|job description|search jobs|jobs)$/i.test(title)) continue;
      for (const a of entry.apply ? [entry.apply] : panel.querySelectorAll('a[href],iframe[src]')) {
        if (!visible(a) || body?.contains(a)) continue;
        const link = new URL(a.href || a.src);
        const parts = link.pathname.match(/^\/([a-z0-9_-]+)\/jobs\/(\d{1,20})\/?$/i);
        if (!parts || !/^https:\/\/(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io$/.test(link.origin)) continue;
        const url = link.origin.replace('://boards.', '://job-boards.') + '/' + parts[1] + '/jobs/' + parts[2];
        const description = entry.description || body.innerText.trim();
        if (!description || candidates.has(url)) continue;
        candidates.set(url, { sourceWebsite: 'greenhouse', externalId: parts[2], url, title, description,
          company: text('[data-testid="company-name"],.company-name,.job__company') || entry.company || '',
          location: text('[data-testid="job-location"],.job__location,.location') || entry.location || '',
          salaryText: text('[data-testid="salary"],.pay-range'), details: entry.details || text('[data-testid="employment-type"],.job__employment-type'),
          capturedAt: new Date().toISOString(), extractionMethod: 'greenhouse-dom', warnings: [],
          captureReport: { jobId: parts[2], method: 'greenhouse-dom', titleLength: title.length } });
      }
    }
    if (candidates.size === 1 && location.href === expected) return candidates.values().next().value;
    const frames = [...document.querySelectorAll('iframe[src]')].filter(visible).map(f => f.src)
      .filter(src => /^https:\/\/(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/[a-z0-9_-]+\/jobs\/\d{1,20}\/?(?:[?#]|$)/i.test(src));
    if (!candidates.size && frames.length === 1 && location.href === expected) return { greenhouseFrame: frames[0] };
    const links = document.querySelectorAll('a[href*="greenhouse.io/"][href*="/jobs/"]').length;
    return fail('Select a job in MyGreenhouse or open its employer listing. Capture report: descriptions=' +
      bodies.length + ', panels=' + panels.size + ', links=' + links + ', apply=' + applyLinks.length + ', frames=' + frames.length + ', matches=' + candidates.size);
  }
  if (!match || !/^https:\/\/(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io$/.test(location.origin))
    return fail('Open an individual Greenhouse job listing, then capture again.');
  const [, board, id] = match;
  const host = location.hostname.replace(/^boards\./, 'job-boards.');
  const url = 'https://' + host + '/' + board + '/jobs/' + id;
  const clean = text => (text || '').replace(/\s+/g, ' ').trim();
  const visible = node => node.getClientRects().length && !node.closest('form,aside,footer,[hidden]');
  const field = selector => clean([...document.querySelectorAll(selector)].find(visible)?.innerText);
  for (let attempt = 0; attempt < 9; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 250));
    if (location.href !== expected) return fail('The Greenhouse job changed. Capture it again.');
    const canonical = document.querySelector('link[rel="canonical"]')?.href.match(/\/jobs\/(\d+)/)?.[1];
    if (canonical && canonical !== id) continue;
    const title = field('.job__title h1, .job__header h1, h1.app-title') || metadata.title;
    if (!title || /^(?:apply for this job|job application)$/i.test(title)) continue;
    const post = metadata.title && metadata.title.toLowerCase() !== title.toLowerCase() ? {} : metadata;
    const sections = [...document.querySelectorAll('.job__description, #content')].filter(visible);
    const body = sections.find(node => node.matches('.job__description')) || sections[0];
    const description = (body && !body.querySelector('form,input,textarea') ? body.innerText.trim() : '') || post.description;
    if (!description) continue;
    const pageTitle = clean(document.title);
    const prefix = 'Job Application for ' + title + ' at ';
    const company = field('.job__company, .company-name').replace(/^at\s+/i, '') || post.company ||
      (pageTitle.startsWith(prefix) ? pageTitle.slice(prefix.length).trim() : '');
    const locationText = field('.job__location, #header .location, .app-title ~ .location') || post.location || '';
    const ranges = [...document.querySelectorAll('.pay-range')].filter(visible).map(node => clean(node.innerText));
    const payLines = description.split(/\n/).map(clean).filter(line =>
      /^(?:[a-z ]{0,30}(?:salary|compensation|pay)(?: range)?|level [ivx0-9]+)\s*:\s*.*[$£€₹]\s*\d/i.test(line));
    const salaryText = (ranges.length ? ranges : payLines).join(' · ') || post.salary || '';
    const details = [post.type, field('.job__department'), field('.job__employment-type'),
      ...description.split(/\n/).map(clean).filter(line => /^(?:employment type|job type|department|workplace type):\s*.{1,100}$/i.test(line))]
      .filter(Boolean);
    return { sourceWebsite: 'greenhouse', externalId: id, url, title, company, location: locationText,
      salaryText: salaryText.slice(0, 1000), details: [...new Set(details)].join(' · '), description,
      capturedAt: new Date().toISOString(), extractionMethod: 'greenhouse-dom', warnings: [],
      captureReport: { jobId: id, method: 'greenhouse-dom', titleLength: title.length } };
  }
  return fail('Greenhouse job details are not visible. Open the original listing and wait for the description to load.');
}
