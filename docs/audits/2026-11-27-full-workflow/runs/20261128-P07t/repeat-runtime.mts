await import('../20261128-P05am/image-retry-runtime.mts')
const { verifyRepeatedScopedSplits } = await import('../../../../../backend/tests/helpers/scoped-repeat.js')
console.log(JSON.stringify({ mode: 'six-scoped-commits-two-episodes', ...verifyRepeatedScopedSplits() }))
