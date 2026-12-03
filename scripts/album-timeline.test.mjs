import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { albumTimelineReleaseTypes, availableAlbumTimelineDecades, buildAlbumTimeline, ALBUM_TIMELINE_ARTIST_LIMIT } from '../src/albumTimeline.mjs'

const albumsPage = readFileSync(new URL('../src/pages/Albums.jsx', import.meta.url), 'utf8')

test('Albums page starts in timeline mode and includes the grid view option', () => {
  assert.match(albumsPage, /useCachedState\('albums:view', 'timeline'\)/)
  assert.match(albumsPage, /aria-label=\{t\('Timeline view'\)\}/)
  assert.match(albumsPage, /aria-label=\{t\('Grid view'\)\}/)
  assert.match(albumsPage, /buildAlbumTimeline\(timelineAlbums, undefined, timelineDecade\)/)
  assert.match(albumsPage, /aria-label="Decade"/)
  assert.match(albumsPage, /viewMode === 'timeline' \? \(/)
  assert.match(albumsPage, /viewport\.scrollLeft = viewport\.scrollWidth/)
  assert.match(albumsPage, /timelineColumns\.yearWidths\.map\(width => `minmax\(\$\{width\}px, 1fr\)`\)/)
  assert.match(albumsPage, /right: timelineColumns\.unknownWidth/)
  assert.match(albumsPage, /border-r-2 border-border\/70/)
  assert.match(albumsPage, /w-full overflow-x-auto rounded-2xl border/)
  assert.match(albumsPage, /min-w-full w-max/)
  assert.match(albumsPage, /albumTimeline\.rows\.length, timelineDecade/)
  assert.match(albumsPage, /layout="position"/)
  assert.match(albumsPage, /iconClassName="h-8 w-8"/)
  assert.match(albumsPage, /transition-transform duration-200 hover:z-20 hover:scale-110/)
  assert.match(albumsPage, /aria-label="Move to earlier decade"/)
  assert.match(albumsPage, /aria-label="Move to later decade"/)
  assert.match(albumsPage, /event\.key === 'ArrowLeft'/)
  assert.match(albumsPage, /event\.key === 'ArrowRight'/)
  assert.match(albumsPage, /const TIMELINE_COVER_SIZE = \d+/)
  assert.match(albumsPage, /shown=\{viewMode === 'timeline' \? timelineShownTypes : shownTypes\}/)
  assert.match(albumsPage, /viewMode === 'timeline' && albumTimeline\.rows\.length === 0/)
  assert.match(albumsPage, /\[decadeKey\]: \{ \.\.\.\(current\[decadeKey\] \|\| \{\}\), \[type\]: shown \}/)
})

test('timeline defaults to albums plus EPs and singles before 2000, and albums from 2000 onward', () => {
  assert.deepEqual([...albumTimelineReleaseTypes(1990)], ['album', 'ep', 'single'])
  assert.deepEqual([...albumTimelineReleaseTypes(2000)], ['album'])
  assert.deepEqual([...albumTimelineReleaseTypes(null)], ['album'])
})

test('timeline release-type choices override decade defaults', () => {
  assert.deepEqual([...albumTimelineReleaseTypes(2010, { 2010: { ep: true, single: true, album: false } })], ['ep', 'single'])
  assert.deepEqual([...albumTimelineReleaseTypes(1990, { 1990: { ep: false, single: false } })], ['album'])
})

test('release-type choices in one decade do not change defaults in another', () => {
  const overrides = { 1990: { ep: false, single: false }, 2010: { single: true } }

  assert.deepEqual([...albumTimelineReleaseTypes(1990, overrides)], ['album'])
  assert.deepEqual([...albumTimelineReleaseTypes(2000, overrides)], ['album'])
  assert.deepEqual([...albumTimelineReleaseTypes(2010, overrides)], ['album', 'single'])
  assert.deepEqual([...albumTimelineReleaseTypes(2010, { single: true })], ['album'])
})

test('timeline stacks toggle the full artist row, with the colored line as a control', () => {
  assert.match(albumsPage, /const toggleTimelineArtist = name => setExpandedTimelineArtists/)
  assert.match(albumsPage, /onClick=\{\(\) => toggleTimelineArtist\(artist\.name\)\}/)
  assert.match(albumsPage, /left-44 top-1\/2 z-0 h-2/)
  assert.match(albumsPage, /z-30 flex min-w-0 items-center gap-2 bg-surface/)
})

test('timeline sorts artists by visible release count and caps the result at 25', () => {
  const albums = []
  for (let artist = 0; artist < 30; artist++) {
    for (let release = 0; release < 30 - artist; release++) {
      albums.push({ album_artist: `Artist ${artist}`, title: `Release ${release}`, year: 2000 + release })
    }
  }

  const timeline = buildAlbumTimeline(albums)

  assert.equal(ALBUM_TIMELINE_ARTIST_LIMIT, 25)
  assert.equal(timeline.artistCount, 30)
  assert.equal(timeline.rows.length, 25)
  assert.deepEqual(timeline.rows.slice(0, 3).map(artist => artist.albums.length), [30, 29, 28])
  assert.equal(timeline.rows.at(-1).name, 'Artist 24')
})

test('same-year stacks put the largest album or EP first', () => {
  const timeline = buildAlbumTimeline([
    { album_artist: 'Artist', title: 'Single', year: 2000, release_type: 'single', track_count: 1 },
    { album_artist: 'Artist', title: 'Small EP', year: 2000, release_type: 'ep', track_count: 4 },
    { album_artist: 'Artist', title: 'Album', year: 2000, release_type: 'album', track_count: 12 },
    { album_artist: 'Artist', title: 'Big EP', year: 2000, release_type: 'ep', track_count: 8 },
  ])

  assert.deepEqual(timeline.rows[0].albums.map(album => album.title), ['Album', 'Big EP', 'Small EP', 'Single'])
})

test('collapsed timeline stacks render only the three visible cover layers', () => {
  assert.match(albumsPage, /const stackReleases = releases\.slice\(0, 3\)/)
  assert.match(albumsPage, /stackReleases\.map\(\(album, index\)/)
  assert.match(albumsPage, /Math\.min\(8, 16 \/ \(stackReleases\.length - 1\)\)/)
  assert.match(albumsPage, /top: 0/)
  assert.match(albumsPage, /gap-0\.5.*py-1/)
})

test('decade filtering ranks only that decade and provides a full ten-year axis', () => {
  const albums = [
    { album_artist: 'Older artist', title: 'Old', year: 1998 },
    ...Array.from({ length: 3 }, (_, index) => ({ album_artist: '2010s artist', title: `2010s ${index}`, year: 2011 + index })),
    ...Array.from({ length: 2 }, (_, index) => ({ album_artist: '2020s artist', title: `2020s ${index}`, year: 2020 + index })),
    { album_artist: 'No year', title: 'Unknown' },
  ]
  const timeline = buildAlbumTimeline(albums, ALBUM_TIMELINE_ARTIST_LIMIT, 2010)

  assert.deepEqual(availableAlbumTimelineDecades(albums), [2020, 2010, 1990])
  assert.deepEqual(timeline.rows.map(artist => artist.name), ['2010s artist'])
  assert.equal(timeline.rows[0].albums.length, 3)
  assert.deepEqual(timeline.years, [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019])
})

test('large decade timelines compute year bounds without overflowing arguments', () => {
  const albums = Array.from({ length: 130_000 }, () => ({
    album_artist: 'One Artist',
    title: 'Release',
    year: 2001,
  }))

  const timeline = buildAlbumTimeline(albums, ALBUM_TIMELINE_ARTIST_LIMIT, 2000)

  assert.equal(timeline.rows[0].albums.length, albums.length)
  assert.deepEqual(timeline.years, [2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, 2009])
})

test('current decade axis ends at the present or latest dated release', () => {
  const currentYear = new Date().getFullYear()
  const currentDecade = Math.floor(currentYear / 10) * 10
  const timeline = buildAlbumTimeline([
    { album_artist: 'Current artist', title: 'Release', year: currentYear },
  ], ALBUM_TIMELINE_ARTIST_LIMIT, currentDecade)

  assert.deepEqual(timeline.years, Array.from(
    { length: currentYear - currentDecade + 1 },
    (_, index) => currentDecade + index
  ))
})

test('timeline groups case-insensitive artist names and sorts dated releases before unknown years', () => {
  const timeline = buildAlbumTimeline([
    { album_artist: 'Björk', title: 'Undated' },
    { album_artist: 'björk', title: 'Later', year: '2001-06-01' },
    { album_artist: 'Björk', title: 'Earlier', year: 1993 },
    { artists: 'Unknown Artist', title: 'Unknown year', year: 'n/a' },
  ])

  assert.deepEqual(timeline.rows.map(artist => artist.name), ['Björk', 'Unknown Artist'])
  assert.deepEqual(timeline.rows[0].albums.map(album => album.title), ['Earlier', 'Later', 'Undated'])
  assert.deepEqual(timeline.years, [1990, 1991, 1992, 1993, 1994, 1995, 1996, 1997, 1998, 1999, 2000, 2001])
})
