// $csp rules may restrict a page, not make it report its address somewhere.
// Takes one or more comma-separated policies; '' when nothing is left.
export const safeCsp = (csp) => String(csp || '').split(',')
  .map((policy) => policy.split(';').map((d) => d.trim()).filter((d) => d && !/^report-/i.test(d)).join('; '))
  .filter(Boolean).join(', ')
