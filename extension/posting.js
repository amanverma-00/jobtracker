// Runs inside the active tab. Accept only a single JobPosting from the current listing.
export function readPosting() {
  const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  const posts = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      for (const item of [JSON.parse(script.textContent)].flat()) {
        for (const entry of [item, ...[item?.['@graph'] || []].flat()]) {
          if (![entry?.['@type']].flat().includes('JobPosting')) continue;
          if (entry.url) {
            const link = new URL(entry.url, location.href);
            if (link.hostname.replace(/^www\./, '') !== location.hostname.replace(/^www\./, '') ||
                link.pathname.replace(/\/$/, '') !== location.pathname.replace(/\/$/, '')) continue;
          }
          posts.push(entry);
        }
      }
    } catch { /* Ignore malformed metadata. */ }
  }
  if (posts.length !== 1) return {};
  const job = posts[0];
  const template = document.createElement('template');
  template.innerHTML = typeof job.description === 'string' ? job.description : '';
  template.content.querySelectorAll('script,style,noscript').forEach(node => node.remove());
  template.content.querySelectorAll('br,li,p,div,h2,h3').forEach(node => node.after('\n'));
  const places = [job.jobLocation].flat().map(place => {
    const address = place?.address;
    return [address?.addressLocality, address?.addressRegion, address?.addressCountry?.name || address?.addressCountry]
      .map(clean).filter(Boolean).join(', ');
  }).filter(Boolean);
  const value = job.baseSalary?.value;
  const amount = value?.value ?? (value?.minValue && value?.maxValue ? [value.minValue, value.maxValue].join(' – ') : '');
  return {
    title: clean(job.title), company: clean(job.hiringOrganization?.name),
    location: places.join(' · ') || (job.jobLocationType === 'TELECOMMUTE' ? 'Remote' : ''),
    salary: amount ? [clean(job.baseSalary.currency), amount, clean(value.unitText)].filter(Boolean).join(' ') : '',
    type: [job.employmentType].flat().map(clean).filter(Boolean).join(', ').replaceAll('_', ' '),
    description: template.content.textContent.split('\n').map(clean).filter(Boolean).join('\n'),
  };
}
