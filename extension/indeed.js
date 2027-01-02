// chrome.scripting serializes this function, so keep its helpers inside it.
export async function extractIndeedJob() {
  const page = new URL(location.href);
  const direct = /^\/(?:m\/)?viewjob\/?$/.test(page.pathname);
  const keys = page.searchParams.getAll(direct ? 'jk' : 'vjk');
  const key = keys[0];
  const fail = captureError => ({ captureError });
  if (!/^https:\/\/(?:www\.|in\.)?indeed\.com$/.test(page.origin) ||
      (!direct && page.pathname !== '/' && !/^\/(?:jobs|q-[^/]+)\/?$/.test(page.pathname)) ||
      keys.length !== 1 || !/^[a-f0-9]{16}$/i.test(key || '')) {
    return fail('Open a specific Indeed job in a new tab, then capture it again.');
  }
  const id = key.toLowerCase();
  const host = page.hostname === 'in.indeed.com' ? page.hostname : 'www.indeed.com';
  const url = 'https://' + host + '/viewjob?jk=' + id;
  const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  const lines = value => value.split(/\r?\n/).map(clean).filter(Boolean);
  const parseHtml = value => {
    const template = document.createElement('template');
    template.innerHTML = typeof value === 'string' ? value : '';
    template.content.querySelectorAll('script,style,noscript').forEach(node => node.remove());
    template.content.querySelectorAll('br,li,p,div,h2,h3').forEach(node => node.after('\n'));
    return lines(template.content.textContent).join('\n');
  };
  function structured() {
    if (!direct) return {};
    const posts = [];
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const json = JSON.parse(script.textContent);
        for (const item of [json].flat()) {
          for (const post of [item, ...[item?.['@graph'] || []].flat()]) {
            if (![post?.['@type']].flat().includes('JobPosting')) continue;
            const linked = post.url && new URL(post.url, page).searchParams.get('jk');
            if (linked && linked.toLowerCase() !== id) continue;
            posts.push(post);
          }
        }
      } catch { /* Ignore unrelated or malformed metadata. */ }
    }
    return posts.length === 1 ? posts[0] : {};
  }
  const titleSelector = '[data-testid="jobsearch-JobInfoHeader-title"], .jobsearch-JobInfoHeader-title, #jobTitle, [data-testid="job-title"]';
  const bodySelector = '#jobDescriptionText, [data-testid="jobDescriptionText"], [data-testid="job-description"], [itemprop="description"]';
  const visible = node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden';
  function detailPanel(doc) {
    const frameKey = new URL(doc.URL).searchParams.get('jk');
    if (frameKey && frameKey.toLowerCase() !== id) return;
    const label = [...doc.querySelectorAll('h1,h2,h3,h4,[role="heading"],strong')]
      .find(n => visible(n) && /^full job description$/i.test(clean(n.innerText)));
    const body = [...doc.querySelectorAll(bodySelector)].find(visible);
    const anchor = body || label;
    if (!anchor) return;
    for (let root = anchor.parentElement; root && root !== doc.body; root = root.parentElement) {
      const before = n => visible(n) && (n.compareDocumentPosition(anchor) & 4);
      const heading = [...root.querySelectorAll(titleSelector)].find(before) ||
        [...root.querySelectorAll('h1,h2,h3,[role="heading"]')].find(n => before(n) &&
          !/^(?:full job description|job description|job details|jobs for you|welcome\b|profile insights|benefits|location|pay|job type)/i.test(clean(n.innerText)));
      if (!heading || root.querySelectorAll('[data-jk]').length > 1) continue;
      const content = root.innerText;
      const header = lines(content.slice(content.indexOf(heading.innerText) + heading.innerText.length));
      const details = content.split(/job details\s*\n/i)[1]?.split(/full job description/i)[0] || '';
      const description = body?.innerText || content.split(/full job description\s*\n/i)[1]?.split(/\n(?:report job|similar jobs|show more jobs)\s*$/im)[0];
      if (description) return { root, heading, description, header, details };
    }
  }
  let reason = 'description missing';
  for (let attempt = 0; attempt < 13; attempt++) {
    if (location.href !== page.href) return fail('The selected Indeed job changed. Capture it again.');
    if (attempt) await new Promise(resolve => setTimeout(resolve, 250));
    const panel = [...document.querySelectorAll('#jobsearch-ViewjobPaneWrapper, #vjs-container, .jobsearch-ViewJobLayout, [data-testid="jobsearch-ViewjobPane"]')].find(visible);
    const fallback = !direct && !(panel?.querySelector(titleSelector) && panel.querySelector(bodySelector))
      ? [document, ...[...document.querySelectorAll('iframe')].filter(visible).map(f => f.contentDocument).filter(Boolean)]
        .map(detailPanel).find(Boolean) : null;
    const root = fallback?.root || panel || (direct ? document : document.querySelector('#jobDescriptionText')?.closest('section'));
    if (!root) continue;
    const find = selector => [...root.querySelectorAll(selector)].find(node => node.getClientRects().length);
    const text = selector => clean(find(selector)?.innerText);
    const heading = fallback?.heading || find(titleSelector);
    const href = heading?.querySelector('a[href]')?.href;
    const shown = heading?.dataset.jk || heading?.closest('[data-jk]')?.dataset.jk ||
      (href && new URL(href, page).searchParams.get('jk'));
    if (shown && shown.toLowerCase() !== id) { reason = 'job ID mismatch'; continue; }
    const metadata = structured();
    const visibleTitle = clean(heading?.innerText).replace(/\s*[-–]\s*job post$/i, '').trim();
    const post = visibleTitle && clean(metadata.title) && clean(metadata.title).toLowerCase() !== visibleTitle.toLowerCase()
      ? {} : metadata;
    const title = (visibleTitle || clean(post.title) || (direct ? text('main h1') : ''))
      .replace(/\s*[-–]\s*job post$/i, '').trim();
    const body = find(bodySelector);
    const description = (fallback?.description?.trim() || body?.innerText.trim() || parseHtml(post.description))
      .replace(/^full job description\s*\n/i, '').trim();
    if (!title || /^(?:job details|full job description|jobs|indeed)$/i.test(title) || !description) {
      reason = description ? 'title missing' : 'description missing';
      continue;
    }
    const header = fallback?.header || [];
    const hasAddress = header.length >= 2 && /,|^remote$/i.test(header[1]) && !/apply|salary|job details/i.test(header[0]);
    const company = text('[data-testid="inlineHeader-companyName"] a, [data-testid="company-name"] a') ||
      text('[data-testid="inlineHeader-companyName"], [data-testid="company-name"], .jobsearch-InlineCompanyRating-companyHeader') ||
      clean(post.hiringOrganization?.name) || (hasAddress ? header[0] : '');
    const address = [post.jobLocation].flat()[0]?.address;
    const locationText = text('[data-testid="inlineHeader-companyLocation"], [data-testid="job-location"], [data-testid="jobsearch-JobInfoHeader-companyLocation"]') ||
      [address?.addressLocality, address?.addressRegion, address?.addressCountry?.name || address?.addressCountry].map(clean).filter(Boolean).join(', ') ||
      (post.jobLocationType === 'TELECOMMUTE' ? 'Remote' : '') || (hasAddress ? header[1] : '');
    const panelLines = lines(find('#jobDetailsSection, [data-testid="job-details"]')?.innerText || fallback?.details || '');
    const summary = lines(find('#salaryInfoAndJobType')?.innerText || '')
      .flatMap(line => line.split(/\s+[-–]\s+(?=full[ -]time|part[ -]time|contract|internship|permanent|temporary)/i))
      .map(line => line.replace(/^[-–]\s*/, ''));
    const pay = /(?:[₹$£€]|\b(?:INR|USD|GBP|EUR|CAD|AUD)\b)\s*[\d,.]+/i;
    const base = post.baseSalary?.value;
    const amount = base?.value ?? (base?.minValue && base?.maxValue ? [base.minValue, base.maxValue].join(' – ') : '');
    const payLine = lines(description).find(line => /^(?:pay|salary)\s*:/i.test(line) && pay.test(line));
    const salaryText = text('[data-testid="salary-info"], [data-testid="salaryInfoAndJobType-salary"]') ||
      [...summary,...panelLines].find(line => pay.test(line)) || payLine?.replace(/^(?:pay|salary)\s*:\s*/i, '') ||
      (amount ? [clean(post.baseSalary.currency), amount, clean(base.unitText)].filter(Boolean).join(' ') : '');
    const jobType = lines(description).find(line => /^job types?\s*:/i.test(line))?.replace(/^job types?\s*:\s*/i, '');
    const types = [...summary, ...panelLines, jobType || ''].flatMap(line => line.split(/,\s*/)).filter(line =>
      /^(?:full[ -]time|part[ -]time|permanent|contract(?:ual)?|temporary|internship|freelance|fresher|remote|hybrid|on-site|[a-z0-9 -]+ shift|monday to friday)$/i.test(line));
    if (!types.length) types.push(...[post.employmentType].flat().map(clean).filter(Boolean).map(s => s.replaceAll('_', ' ')));
    if (location.href !== page.href) return fail('The selected Indeed job changed. Capture it again.');
    return {
      sourceWebsite: 'indeed', externalId: id, url, title, company, location: locationText,
      salaryText, details: [...new Set(types)].join(' · '), description,
      capturedAt: new Date().toISOString(), extractionMethod: 'indeed-dom', warnings: [],
      captureReport: { method: 'indeed-dom', jobId: id, titleLength: title.length, descriptionLength: description.length },
    };
  }
  return fail('Indeed job details are not visible (' + reason + '). Try the direct listing: ' + url);
}
