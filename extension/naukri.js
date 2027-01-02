export async function extractNaukriJob(expected, metadata = {}) {
  const match = location.pathname.match(/^\/job-listings-[a-z0-9%._~-]+-(\d{12})\/?$/i);
  const fail = captureError => ({ captureError });
  if (!match || !/^https:\/\/(?:www\.)?naukri\.com$/.test(location.origin))
    return fail('Open a Naukri job in its own tab, then capture it again.');
  const id = match[1];
  const url = 'https://www.naukri.com' + location.pathname.replace(/\/$/, '');
  const clean = value => (value || '').replace(/\s+/g, ' ').trim();
  const visible = (root, selector) => [...root.querySelectorAll(selector)].find(node => node.getClientRects().length);
  for (let i = 0; i < 9; i++) {
    if (i) await new Promise(resolve => setTimeout(resolve, 250));
    if (expected !== location.href) return fail('The selected Naukri job changed. Capture it again.');
    const canonical = document.querySelector('link[rel="canonical"]')?.href.match(/-(\d{12})\/?(?:[?#]|$)/)?.[1];
    if (canonical && canonical !== id) continue;
    const header = visible(document, '[class*="styles_jd-header__"], .jd-header, [data-testid="job-header"]') || document;
    const field = selector => clean(visible(header, selector)?.innerText);
    const heading = field('h1[class*="styles_jd-header-title"], h1.jd-header-title, h1[data-testid="job-title"]') ||
      field('main h1, .jd-header h1');
    const post = heading && metadata.title && heading.toLowerCase() !== metadata.title.toLowerCase() ? {} : metadata;
    const title = heading || post.title;
    const body = visible(document, '[class*="styles_JDC__dang-inner-html"], .dang-inner-html, [data-testid="job-description"], [itemprop="description"]');
    const description = (body?.innerText || post.description || '').trim().replace(/^job description\s*\n/i, '').trim();
    if (!title || /^(?:job description|naukri|jobs|access denied)$/i.test(title) || !description) continue;
    const company = field('[class*="styles_jd-header-comp-name"] > a, .jd-header-comp-name > a, [data-testid="company-name"]') || post.company || '';
    const locationText = field('[class*="styles_jhc__location"], .location .loc, [data-testid="job-location"]') || post.location || '';
    const pay = field('[class*="styles_jhc__salary"], .salary .sal, [data-testid="salary"]');
    const salaryText = /not disclosed|not mentioned/i.test(pay) ? '' : pay || post.salary || '';
    const experience = field('[class*="styles_jhc__exp"], .exp .expwdth, [data-testid="experience"]');
    const parts = experience ? ['Experience: ' + experience] : [];
    for (const row of document.querySelectorAll('[class*="styles_other-details"], .other-details, [data-testid="job-fact"]')) {
      if (!row.getClientRects().length) continue;
      const label = clean(row.querySelector('label,dt')?.innerText).replace(/\s*:$/, '');
      const value = clean(row.querySelector('span,dd')?.innerText);
      if (/^(employment type|role category|industry type|department|work mode)$/i.test(label) && value)
        parts.push(label + ': ' + value);
    }
    if (post.type && !parts.some(part => /^employment type/i.test(part))) parts.push('Employment type: ' + post.type);
    return { sourceWebsite: 'naukri', externalId: id, url, title: title.slice(0, 500), company: company.slice(0, 500), location: locationText.slice(0, 500),
      salaryText: salaryText.slice(0, 1000), details: [...new Set(parts)].join(' · ').slice(0, 5000), description: description.slice(0, 100000), warnings: [],
      capturedAt: new Date().toISOString(), extractionMethod: 'naukri-dom',
      captureReport: { jobId: id, method: 'naukri-dom', titleLength: title.length } };
  }
  return fail('Naukri job details are not visible. Open the full job description, wait for it to load and try again.');
}
