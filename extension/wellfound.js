export async function extractWellfoundJob(expected, metadata = {}) {
  const path = location.pathname.replace(/\/$/, '');
  const id = path.match(/^\/jobs\/(\d{1,15})(?:-[a-z0-9%._~-]+)?$/i)?.[1];
  const fail = captureError => ({ captureError });
  if (!id || !/^https:\/\/(?:www\.)?wellfound\.com$/.test(location.origin))
    return fail('Open the individual Wellfound listing in a new tab before capturing.');
  const clean = value => (value || '').replace(/\s+/g, ' ').trim();
  const url = 'https://wellfound.com' + path;
  const rootText = node => clean(node?.innerText);
  const visible = node => node.getClientRects().length && !node.closest('aside,nav,footer,[hidden]');
  let reason;
  for (let attempt = 0; attempt < 17; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 250));
    if (location.href !== expected) return fail('The Wellfound listing changed. Capture again.');
    const canonical = document.querySelector('link[rel="canonical"]')?.href.match(/\/jobs\/(\d+)/)?.[1];
    if (canonical && canonical !== id) { reason = 'listing ID mismatch'; continue; }
    const pageTitle = clean(document.title).replace(/\s*\|\s*Wellfound.*$/i, '');
    const descriptions = [...document.querySelectorAll('[class*="styles_description__"], [data-testid="job-description"], [itemprop="description"]')].filter(visible);
    const detail = descriptions.length === 1 ? descriptions[0] : null;
    const root = detail?.closest('[role="dialog"], dialog') || detail?.closest('main') ||
      (detail ? document.body : document.querySelector('main') || document.body);
    const find = selector => [...root.querySelectorAll(selector)].find(visible);
    const h1 = find('[data-testid="job-title"]') || find('h1');
    const title = rootText(h1) || metadata.title || (canonical === id && pageTitle.split(' at ').length > 1 ? pageTitle.split(' at ')[0] : '');
    if (!title || /^(jobs|about the job|wellfound|access denied)$/i.test(title)) { reason = 'title missing'; continue; }
    const post = metadata.title && metadata.title.toLowerCase() !== title.toLowerCase() ? {} : metadata;
    const about = [...root.querySelectorAll('h2,h3,h4,[role="heading"],strong')].find(node => visible(node) && /^(about the (job|role)|job description):?$/i.test(rootText(node)));
    const body = detail || find('[data-testid="job-description"], [itemprop="description"]');
    let description = body?.innerText.trim() || post.description || '';
    if (!description && about) {
      // Keep nested section headings, but stop before company and recommendation panels.
      const scope = about.closest('section,article') || root;
      const end = [...scope.querySelectorAll('h2,aside,footer,nav,form,[data-testid="apply-button"]')]
        .find(node => about.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
      const range = document.createRange();
      range.selectNodeContents(scope);
      range.setStartAfter(about);
      if (end) range.setEndBefore(end);
      const fragment = range.cloneContents();
      fragment.querySelectorAll('script,style,button,[hidden],[aria-hidden="true"]').forEach(node => node.remove());
      fragment.querySelectorAll('br,p,li,h3,h4,div').forEach(node => node.after('\n'));
      description = fragment.textContent.split('\n').map(clean).filter(Boolean).join('\n');
    }
    description = description.replace(/^about the job\s*\n/i, '').trim();
    if (!description) { reason = 'description missing'; continue; }
    const company = rootText(find('[data-testid="company-name"], [itemprop="hiringOrganization"] [itemprop="name"]')) ||
      post.company || (pageTitle.startsWith(title + ' at ') ? pageTitle.slice(title.length + 4).split(' • ')[0].trim() : '');
    const beforeAbout = node => visible(node) && (!about || !!(node.compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING));
    const labels = [...root.querySelectorAll('dt,span,div,h3,h4,p,strong')].filter(node =>
      node.childElementCount === 0 && beforeAbout(node));
    function fact(name) {
      const label = labels.find(node => rootText(node).replace(/:$/, '').toLowerCase() === name);
      const value = label?.nextElementSibling;
      return value && beforeAbout(value) && rootText(value).length <= 200 ? rootText(value) : '';
    }
    const items = [...root.querySelectorAll('li')].filter(node =>
      h1 && beforeAbout(node) && (h1.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING))
      .map(node => rootText(node).replace(/^\|\s*/, '')).filter(value => value.length <= 150);
    const compensation = rootText(find('[data-testid="compensation"]')) ||
      items.find(item => /^(?:[$₹£€]|(?:INR|USD|EUR|GBP)\s*)\s*\d/i.test(item)) || '';
    const [salary, equity] = compensation.split(/\s*•\s*/);
    const details = items.filter(item => /^(?:full[ -]time|part[ -]time|internship|contract|freelance|\d+\+? years? of exp(?:erience)?)$/i.test(item));
    for (const name of ['Remote Work Policy', 'Visa Sponsorship', 'Relocation']) {
      const value = fact(name.toLowerCase());
      if (value) details.push(name + ': ' + value);
    }
    if (equity) details.push('Equity: ' + equity);
    if (post.type && !items.some(item => /time|internship|contract/i.test(item))) details.push(post.type);
    return { sourceWebsite: 'wellfound', externalId: id, url, title, company,
      location: fact('job location') || rootText(find('[data-testid="job-location"]')) || post.location ||
        (company && pageTitle.startsWith(title + ' at ' + company + ' • ') ? pageTitle.split(' • ').slice(1).join(' • ') : ''),
      salaryText: salary || post.salary || '', details: [...new Set(details)].join(' · '), description,
      capturedAt: new Date().toISOString(), extractionMethod: 'wellfound-dom', warnings: [],
      captureReport: { jobId: id, method: 'wellfound-dom', titleLength: title.length } };
  }
  return fail('Wellfound capture failed (' + reason + ', job ' + id + '). Refresh the listing and capture again.');
}
