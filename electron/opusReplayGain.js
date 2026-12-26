'use strict'

function nativeVorbisTags(metadata) {
  const native = metadata?.native
  if (!native || typeof native !== 'object') return []
  for (const [tagType, tags] of Object.entries(native)) {
    if (String(tagType).toLowerCase() !== 'vorbis' || !Array.isArray(tags)) continue
    return tags
  }
  return []
}

function nativeTagValue(tags, id) {
  const wanted = String(id).toLowerCase()
  const tag = tags.find(item => String(item?.id || '').toLowerCase() === wanted)
  if (!tag) return null
  const values = Array.isArray(tag.value) ? tag.value : [tag.value]
  for (const value of values) {
    if (value !== null && value !== undefined && String(value).trim() !== '') return String(value).trim()
  }
  return null
}

function r128Gain(value) {
  const units = Number.parseInt(String(value), 10)
  if (!Number.isFinite(units)) return null
  const db = units / 256
  return { dB: db, ratio: 10 ** (db / 20) }
}

function applyOpusR128Tags(metadata) {
  if (!metadata || String(metadata.format?.codec || '').toLowerCase() !== 'opus') return metadata
  metadata.common ||= {}
  const tags = nativeVorbisTags(metadata)
  if (metadata.common.replayGainTrackGain === undefined) {
    const gain = r128Gain(nativeTagValue(tags, 'R128_TRACK_GAIN'))
    if (gain) metadata.common.replayGainTrackGain = gain
  }
  if (metadata.common.replayGainAlbumGain === undefined) {
    const gain = r128Gain(nativeTagValue(tags, 'R128_ALBUM_GAIN'))
    if (gain) metadata.common.replayGainAlbumGain = gain
  }
  return metadata
}

function replayGainDb(value) {
  if (value && typeof value === 'object') {
    if (Number.isFinite(Number(value.dB))) return `${Number(value.dB)} dB`
    if (Number.isFinite(Number(value.db))) return `${Number(value.db)} dB`
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? `${parsed} dB` : value
  }
  if (typeof value === 'number' && Number.isFinite(value)) return `${value} dB`
  return null
}

module.exports = { applyOpusR128Tags, replayGainDb }
