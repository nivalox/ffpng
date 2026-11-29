const c = (n) => `rgb(var(--${n}) / <alpha-value>)`;
module.exports = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: { extend: { colors: { ink: c('ink'), panel: c('panel'), line: c('line'), fog: c('fog'), main: c('main'), amber: c('amber') } } },
};
