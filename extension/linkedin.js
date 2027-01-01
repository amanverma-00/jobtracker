/* Self-contained: this function is serialized by chrome.scripting.executeScript. */
export async function extractLinkedInJob() {
  try {
  const jobId = (value) => {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || !/(^|\.)linkedin\.com$/.test(url.hostname)) return null;
      const id = url.searchParams.get('currentJobId') || url.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1];
      return /^\d+$/.test(id || '') ? id : null;
    } catch { return null; }
  };
  const initialId = jobId(location.href);
  if (!initialId) throw new Error('Open a LinkedIn job detail page or select a job in search results, then capture again.');
  const clean = (value) => (value || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const visible = (node) => !!node && node.getClientRects().length > 0;
  const find = (root, selectors) => {
    for (const selector of selectors) {
      const node = [...root.querySelectorAll(selector)].find(visible);
      if (node) return node;
    }
    return null;
  };
  const text = (root, selectors) => clean(find(root, selectors)?.innerText);
  const roots = ['.jobs-search__job-details--container', '.jobs-search__job-details', '.job-view-layout', '.jobs-details', 'main'];
  const titles = ['.job-details-jobs-unified-top-card__job-title', '.jobs-unified-top-card__job-title', '.top-card-layout__title', 'h1'];
  const descriptions = ['#job-details', '.jobs-description-content__text', '.jobs-description__content', '.show-more-less-html__markup'];
  let root;
  let previous = '';
  let stable = 0;
  for (let attempt = 0; attempt < 16; attempt++) {
    if (jobId(location.href) !== initialId) throw new Error('The selected job changed. Capture again.');
    root = find(document, roots);
    const signature = root ? `${text(root, titles)}\n${text(root, descriptions)}` : '';
    stable = signature && signature === previous ? stable + 1 : 0;
    previous = signature;
    if (root && text(root, titles) && text(root, descriptions) && stable >= 2) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!root) throw new Error('Job details are not visible. Close any application dialog and open the job details, then try again.');
  // On search pages the URL can change before the detail panel. Require panel identity.
  const titleNode = find(root, titles);
  const titleLinks = titleNode ? [...titleNode.querySelectorAll('a[href]')] : [];
  if (titleNode?.matches('a[href]')) titleLinks.push(titleNode);
  const panelIds = titleLinks.map((node) => jobId(node.href)).filter(Boolean);
  for (const node of [root, ...root.querySelectorAll('[data-job-id]')]) {
    const id = node.getAttribute('data-job-id');
    if (id && /^\d+$/.test(id)) panelIds.push(id);
  }
  if (panelIds.length && !panelIds.includes(initialId)) throw new Error('LinkedIn is still showing a different job. Wait for the details to load and capture again.');
  if (!location.pathname.includes('/jobs/view/') && !panelIds.includes(initialId)) {
    throw new Error('Cannot verify the selected job. Open its title in a standalone job tab and capture there.');
  }
  // A plain h1 can be an unrelated LinkedIn section, so only use job-card selectors here.
  let title = text(root, titles.slice(0, -1));
  let titleSource = title ? 'job-card' : '';
  let company = text(root, ['.job-details-jobs-unified-top-card__company-name', '.jobs-unified-top-card__company-name', '.topcard__org-name-link']);
  let jobLocation = text(root, ['.job-details-jobs-unified-top-card__primary-description-container .tvm__text--low-emphasis', '.jobs-unified-top-card__bullet', '.topcard__flavor--bullet']);
  let description = text(root, descriptions);
  const candidateText = (node) => clean(node?.innerText || node?.textContent);
  const isRoleLike = (value) => /\b(?:internship|intern|developer|engineer|designer|analyst|manager|architect|consultant|specialist)\b/i.test(value);
  const validTitle = (value) => value.length >= 3 && value.length <= 300 && !/^(about the job|job description|job details|jobs|overview|qualifications|responsibilities|people you can reach out to|people you may know|meet the hiring team|meet the team|set alert for similar jobs|see more jobs like this|sign in|log in|linkedin)$/i.test(value);
  const misplacedTitle = isRoleLike(jobLocation) && validTitle(jobLocation) ? jobLocation : '';
  if (misplacedTitle) jobLocation = '';
  if (!validTitle(title)) { title = ''; titleSource = ''; }
  const companyNode = find(document, ['.job-details-jobs-unified-top-card__company-name', '.jobs-unified-top-card__company-name', '.topcard__org-name-link', 'a[href*="/company/"]']);
  const jobHeader = companyNode?.closest('header, [class*="top-card"], [class*="job-header"], section') || companyNode?.parentElement?.parentElement;
  if (!company) company = candidateText(companyNode);
  // LinkedIn changes class names often. Read visible semantic content on standalone job pages too.
  if (location.pathname.includes('/jobs/view/')) {
    const heading = [...document.querySelectorAll('h1, [class*="job-title"]')]
      .find((node) => visible(node) && validTitle(candidateText(node)) && !node.closest('#job-details, [class*="description"]'));
    const headerHeading = jobHeader && [...jobHeader.querySelectorAll('h1, [class*="job-title"]')]
      .find((node) => visible(node) && validTitle(candidateText(node)));
    if (!title) {
      const metaTitle = document.querySelector('meta[property="og:title"], meta[name="twitter:title"]')?.content;
      const pageTitle = clean(metaTitle || document.title).replace(/\s*[|·-]\s*LinkedIn.*$/i, '');
      const atCompany = company ? pageTitle.toLowerCase().lastIndexOf(` at ${company.toLowerCase()}`) : -1;
      title = (atCompany > 0 ? pageTitle.slice(0, atCompany) : pageTitle).trim();
      if (!validTitle(title)) title = '';
      if (title) titleSource = 'page-metadata';
    }
    if (!title && misplacedTitle) { title = misplacedTitle; titleSource = 'location-recovery'; }
    if (!title && headerHeading) { title = candidateText(headerHeading); titleSource = 'job-header'; }
    if (!title && heading) { title = candidateText(heading); titleSource = 'page-heading'; }
    if (!company) {
      const area = heading?.closest('section, article, header, main') || root;
      company = text(area, ['a[href*="/company/"]', '[data-testid*="company"]', '[class*="company-name"]']);
    }
    if (!description || description.length < 120) {
      const candidates = [...document.querySelectorAll('[id*="description"], [class*="description"], article, section, [role="region"]')]
        .filter(visible)
        .filter((node) => !node.closest('nav, aside, footer'))
        .map((node) => clean(node.innerText))
        .filter((value) => value.length >= 120 && value.length <= 100000 && !/\n(?:sign in|join now)\s*$/i.test(value));
      const about = candidates.filter((value) => /^about the job\b/i.test(value) || /\nabout the job\b/i.test(value));
      const candidate = (about.length ? about : candidates).sort((a, b) => a.length - b.length)[0];
      if (candidate && candidate.length > description.length) description = candidate;
    }
    if (!jobLocation) jobLocation = text(jobHeader || root, ['[class*="job-location"]', '[data-testid*="location"]', '.topcard__flavor--bullet', '[class*="primary-description"] [class*="text"]']);
    if (!jobLocation && jobHeader) {
      const lines = clean(jobHeader.innerText).split('\n').map(clean).filter(Boolean);
      const companyIndex = lines.findIndex((line) => company && line === company);
      const nearby = lines.slice(Math.max(0, companyIndex + 1), companyIndex + 5);
      jobLocation = nearby.find((line) => line.length < 160 && !isRoleLike(line) && (/\b(remote|hybrid|onsite|on-site)\b/i.test(line) || /,\s*[A-Za-z]{2,}/.test(line)) && !/applicants?|followers?|posted|ago/i.test(line)) || '';
    }
  }
  // Some public layouts combine company and location in one bullet-separated line.
  if (isRoleLike(jobLocation)) jobLocation = '';
  const locationParts = jobLocation.split(/\s*[•·]\s*/).map(clean).filter(Boolean);
  if (locationParts.length >= 2) {
    if (!company) company = locationParts[0];
    if (company && locationParts[0].toLowerCase() === company.toLowerCase()) jobLocation = locationParts.slice(1).join(' · ');
  }
  if (company) {
    const titleParts = title.split(/\s*\|\s*/).map(clean);
    if (titleParts.length > 1 && titleParts.at(-1).toLowerCase() === company.toLowerCase()) title = titleParts.slice(0, -1).join(' | ');
    if (jobLocation.toLowerCase().startsWith(`${company.toLowerCase()} • `)) jobLocation = clean(jobLocation.slice(company.length + 3));
  }
  if (!jobLocation) {
    jobLocation = [...root.querySelectorAll('[class*="location"], [data-testid*="location"], .tvm__text--low-emphasis, .topcard__flavor--bullet')]
      .filter(visible).map(candidateText)
      .find((value) => value && value.length <= 160 && !isRoleLike(value) && value.toLowerCase() !== company.toLowerCase() && !/posted|applicants?|followers?/i.test(value)) || '';
  }
  if (!jobLocation) {
    const lines = clean(root.innerText).split('\n').slice(0, 35).flatMap((line) => line.split(/\s*[•·]\s*/)).map(clean);
    jobLocation = lines.find((value) => value.length <= 100 && !isRoleLike(value) && value.toLowerCase() !== company.toLowerCase()
      && (/\b(?:India|United States|United Kingdom|Canada|Australia|Remote|Hybrid|On-site|Onsite)\b/i.test(value) || /,\s*[A-Za-z]{2,}/.test(value))
      && !/posted|applicants?|followers?|ago/i.test(value)) || '';
  }
  const selectedText = clean(document.getSelection()?.toString());
  if (description.length < 120 && selectedText.length > description.length) description = selectedText;
  const salaryCandidates = [...root.querySelectorAll('.salary-main-rail__compensation-value, .compensation__salary, .job-details-jobs-unified-top-card__job-insight--highlight, [class*="salary"], [class*="compensation"], [data-testid*="salary"]')]
    .filter(visible).map(candidateText).filter((value) => value.length <= 160);
  salaryCandidates.push(...description.split('\n').map(clean).filter((value) => value.length <= 160 && /(?:[$€£₹]\s*\d|\b(?:USD|INR|EUR|GBP)\s*\d|\b\d[\d,.]*\s*(?:LPA|lakh|per\s+(?:year|month|hour))\b)/i.test(value)));
  const paySnippet = description.match(/\b(?:salary|compensation|pay)\s*(?:range)?\s*[:\-]\s*(?:(?:[$€£₹]|USD|INR|EUR|GBP)\s*\d[^\n.!?]{0,70}|\d[^\n.!?]{0,70}(?:LPA|lakh|per\s+(?:year|month|hour)))/i)?.[0];
  if (paySnippet) salaryCandidates.push(clean(paySnippet));
  const salaryText = salaryCandidates.find((value) => /(?:[$€£₹]\s*\d|\b(?:USD|INR|EUR|GBP)\s*\d|\b\d[\d,.]*\s*(?:LPA|lakh|per\s+(?:year|month|hour))\b)/i.test(value)) || '';
  let details = [...root.querySelectorAll('.job-details-jobs-unified-top-card__job-insight, .jobs-unified-top-card__job-insight, .description__job-criteria-list, [class*="job-insight"], [class*="job-criteria"], [data-testid*="job-insight"]')].filter(visible).map(candidateText).filter((value) => value && value.length <= 300);
  if (jobHeader) details.push(...[...jobHeader.querySelectorAll('span, li, div')].filter(visible).map(candidateText)
    .filter((value) => value.length <= 100 && /^(?:full[ -]time|part[ -]time|contract|temporary|internship|remote|hybrid|on[ -]site|entry level|associate|mid[ -]senior level|director|executive|employment type\s*[:\n]|workplace type\s*[:\n]|seniority level\s*[:\n])/i.test(value)));
  details.push(...[...root.querySelectorAll('h3, h4, dt, strong')].filter(visible)
    .filter((node) => /^(?:employment type|workplace type|seniority level|job function|industries)$/i.test(candidateText(node)))
    .map((node) => candidateText(node.parentElement)).filter((value) => value.length <= 160));
  details.push(...description.split('\n').map(clean).filter((value) => value.length <= 160 && /^(?:employment type|workplace type|seniority level|job function|industries|job type|internship type|duration|experience|eligibility)\s*:/i.test(value)));
  details = [...new Set(details.flatMap((value) => value.split(/\s*[•·]\s*|\n/).map(clean).filter(Boolean)))].join(' · ');
  let salary = /[$€£₹]|\b(?:USD|INR|EUR|GBP|salary|lakh|LPA)\b/i.test(salaryText) ? salaryText : '';
  let method = 'linkedin-dom';
  const flatten = (value) => Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value['@graph'] || [])] : [];
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      for (const item of flatten(JSON.parse(script.textContent))) {
        if (![item['@type']].flat().includes('JobPosting')) continue;
        const linkedId = jobId(item.url || '') || jobId(item.mainEntityOfPage?.['@id'] || item.mainEntityOfPage || '');
        if (linkedId !== initialId) continue;
        const html = new DOMParser().parseFromString(String(item.description || ''), 'text/html');
        for (const node of html.querySelectorAll('script,style')) node.remove();
        for (const node of html.querySelectorAll('p,div,li,br')) node.append('\n');
        const structuredDescription = clean(html.body.textContent);
        if (!title && validTitle(clean(item.title))) { title = clean(item.title); titleSource = 'jsonld'; }
        company ||= clean(item.hiringOrganization?.name);
        const address = [item.jobLocation].flat()[0]?.address;
        jobLocation ||= [address?.addressLocality, address?.addressRegion, address?.addressCountry].filter((x) => typeof x === 'string').join(', ');
        const pay = item.baseSalary;
        if (!salary && pay && typeof pay === 'object') {
          const value = pay.value;
          const amount = typeof value === 'number' ? String(value) : value && typeof value === 'object'
            ? [value.minValue ?? value.value, value.maxValue].filter((x) => typeof x === 'number' || typeof x === 'string').join(' – ') : '';
          if (amount) salary = [typeof pay.currency === 'string' ? pay.currency : '', amount, typeof value?.unitText === 'string' ? `per ${value.unitText.toLowerCase()}` : ''].filter(Boolean).join(' ');
        }
        if (!details) details = [item.employmentType].flat().filter((x) => typeof x === 'string').join(' · ');
        if (structuredDescription.length > description.length) {
          description = structuredDescription;
          method = 'linkedin-dom+jsonld';
        }
      }
    } catch { /* Malformed or unrelated page metadata must not break DOM capture. */ }
  }
  if (!salary && /\bunpaid\b/i.test(title) && /\b(?:internship|intern)\b/i.test(title)) salary = 'Unpaid';
  if (jobId(location.href) !== initialId) throw new Error('The selected job changed. Capture again.');
  const warnings = [];
  if (!title) warnings.push('Job title was not found. Enter it before saving.');
  if (!company) warnings.push('Company was not found. Check the listing.');
  if (!jobLocation) warnings.push('Location was not found. Check the listing.');
  if (!salary) warnings.push('Salary was not found. Leave it blank if the listing does not publish one.');
  if (description.length < 120) warnings.push('Description may be incomplete. Expand it on LinkedIn and capture again.');
  const expand = [...root.querySelectorAll('button')].some((node) => visible(node) && /^(show more|see more)\b/i.test(clean(node.innerText)));
  if (expand) warnings.push('A collapsed section was detected. Expand the job description and recapture if text is missing.');
  return {
    externalId: initialId, url: `https://www.linkedin.com/jobs/view/${initialId}/`,
    title, company, location: jobLocation, description, salaryText: salary,
    details, capturedAt: new Date().toISOString(), extractionMethod: method, warnings,
    captureReport: { jobId: initialId, root: root.tagName.toLowerCase(), titleLength: title.length, titleSource, descriptionLength: description.length, panelIdCount: panelIds.length, method },
  };
  } catch (error) {
    // Chrome does not reliably serialize exceptions from injected functions.
    return { captureError: error instanceof Error ? error.message : 'Unable to read this job.' };
  }
}
