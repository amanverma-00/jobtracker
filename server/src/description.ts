/** Remove LinkedIn page chrome from a captured description without rewriting employer text. */
export function cleanLinkedInDescription(input: string): string {
  const original = input.replace(/\r\n?/g, '\n').trim();
  if (!original) return '';
  let lines = original.split('\n').map((line) => line.replace(/\u00a0/g, ' ').trim());
  const jobStart = lines.findIndex((line) => /^about the job$/i.test(line));
  if (jobStart >= 0) lines = lines.slice(jobStart + 1);

  const pageEnd = lines.findIndex((line) => /^(?:set alert for similar jobs|job search faster with premium|about the company|more jobs|see more jobs like this|application history)$/i.test(line));
  if (pageEnd >= 0) lines = lines.slice(0, pageEnd);

  // A closing application pitch is separate from the duties and qualifications.
  const pitchStart = lines.findIndex((line) => /^(?:ready to take the next step\??|apply now and explore your potential.*|see all roles and apply\s*:?)$/i.test(line));
  if (pitchStart >= 0) lines = lines.slice(0, pitchStart);

  while (lines.length && /^(?:|show more|\.\.\.\s*more|…\s*more|apply now)$/i.test(lines.at(-1)!)) lines.pop();
  const cleaned = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return cleaned;
}
