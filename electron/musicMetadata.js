const mm = require('music-metadata')
const { applyOpusR128Tags } = require('./opusReplayGain')

function withOpusR128(metadata) {
  return applyOpusR128Tags(metadata)
}

module.exports = {
  ...mm,
  parseFile: async (...args) => withOpusR128(await mm.parseFile(...args)),
  parseBuffer: async (...args) => withOpusR128(await mm.parseBuffer(...args)),
  parseStream: async (...args) => withOpusR128(await mm.parseStream(...args)),
  parseBlob: async (...args) => withOpusR128(await mm.parseBlob(...args)),
  parseWebStream: async (...args) => withOpusR128(await mm.parseWebStream(...args)),
}
