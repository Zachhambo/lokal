import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { applyOpusR128Tags, replayGainDb } = require('../electron/opusReplayGain')

const metadata = {
  format: { codec: 'Opus' },
  native: { vorbis: [
    { id: 'R128_TRACK_GAIN', value: '-512' },
    { id: 'R128_ALBUM_GAIN', value: '256' },
  ] },
  common: {},
}

applyOpusR128Tags(metadata)
assert.equal(metadata.common.replayGainTrackGain.dB, -2)
assert.equal(metadata.common.replayGainAlbumGain.dB, 1)
assert.equal(replayGainDb(metadata.common.replayGainTrackGain), '-2 dB')

const withStandardTags = {
  format: { codec: 'Opus' },
  native: { vorbis: [{ id: 'R128_TRACK_GAIN', value: '-512' }] },
  common: { replayGainTrackGain: { dB: -3, ratio: 0.707945784 } },
}
applyOpusR128Tags(withStandardTags)
assert.equal(withStandardTags.common.replayGainTrackGain.dB, -3)

console.log('Opus R128 ReplayGain tests passed')
