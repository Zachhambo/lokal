export const ALBUM_TIMELINE_ARTIST_LIMIT = 25

function releaseYear(value) {
  const match = String(value ?? '').match(/^\s*(\d{4})/)
  if (!match) return null
  const year = Number(match[1])
  return year >= 1800 && year <= new Date().getFullYear() + 10 ? year : null
}

export function albumTimelineDecade(value) {
  const year = releaseYear(value)
  return year === null ? null : Math.floor(year / 10) * 10
}

export function availableAlbumTimelineDecades(albums = []) {
  return [...new Set((Array.isArray(albums) ? albums : [])
    .map(album => albumTimelineDecade(album?.year))
    .filter(decade => decade !== null))]
    .sort((left, right) => right - left)
}

export function albumTimelineReleaseTypes(decadeStart, overrides = {}) {
  const types = new Set(['album'])
  if (Number.isInteger(decadeStart) && decadeStart < 2000) {
    types.add('ep')
    types.add('single')
  }
  const decadeOverrides = Number.isInteger(decadeStart) ? overrides?.[decadeStart] : null
  for (const [type, shown] of Object.entries(decadeOverrides || {})) {
    if (typeof shown !== 'boolean') continue
    if (shown) types.add(type)
    else types.delete(type)
  }
  return types
}

function artistNameOf(album) {
  return String(album?.album_artist || album?.artists || '').trim() || 'Unknown Artist'
}

function albumOrder(left, right) {
  const leftType = left?.release_type === 'album' || left?.release_type === 'ep' ? 0 : 1
  const rightType = right?.release_type === 'album' || right?.release_type === 'ep' ? 0 : 1
  return leftType - rightType ||
    (Number(right?.track_count) || 0) - (Number(left?.track_count) || 0) ||
    String(left?.release_type || '').localeCompare(String(right?.release_type || '')) ||
    String(left?.title || '').localeCompare(String(right?.title || ''), undefined, { sensitivity: 'base' })
}

export function buildAlbumTimeline(albums = [], limit = ALBUM_TIMELINE_ARTIST_LIMIT, decadeStart = null) {
  const artists = new Map()
  for (const album of Array.isArray(albums) ? albums : []) {
    const year = releaseYear(album?.year)
    if (Number.isInteger(decadeStart) && (year === null || Math.floor(year / 10) * 10 !== decadeStart)) continue
    const name = artistNameOf(album)
    const key = name.toLocaleLowerCase().replace(/\s+/g, ' ')
    if (!artists.has(key)) artists.set(key, { name, albums: [] })
    artists.get(key).albums.push({ ...album, timelineYear: year })
  }

  const rows = [...artists.values()]
    .map(artist => ({
      ...artist,
      albums: artist.albums.sort((left, right) =>
        (left.timelineYear ?? Infinity) - (right.timelineYear ?? Infinity) ||
        albumOrder(left, right)
      ),
    }))
    .sort((left, right) =>
      right.albums.length - left.albums.length ||
      left.name.localeCompare(right.name, undefined, { sensitivity: 'base' })
    )
    .slice(0, Math.max(0, Number.isFinite(limit) ? Math.floor(limit) : ALBUM_TIMELINE_ARTIST_LIMIT))

  let minimumYear = Infinity
  let lastYear = -Infinity
  for (const artist of rows) {
    for (const album of artist.albums) {
      if (album.timelineYear === null) continue
      if (album.timelineYear < minimumYear) minimumYear = album.timelineYear
      if (album.timelineYear > lastYear) lastYear = album.timelineYear
    }
  }
  const firstYear = minimumYear === Infinity ? null : Math.floor(minimumYear / 5) * 5
  if (lastYear === -Infinity) lastYear = null
  const years = Number.isInteger(decadeStart)
    ? Array.from(
      { length: Math.min(decadeStart + 9, Math.max(new Date().getFullYear(), lastYear ?? decadeStart)) - decadeStart + 1 },
      (_, index) => decadeStart + index
    )
    : firstYear === null ? [] : Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index)

  return { rows, years, artistCount: artists.size }
}
