import React from 'react'
import { api } from '../api'
import { trackArtworkSources } from '../onlineTracks'
import FadeImg from './FadeImg'
import LibraryCoverArt from './LibraryCoverArt'

export default function FolderArtwork({ folder, quality, className = '' }) {
  if (quality !== 'thumbnail' && quality !== 'full') {
    throw new TypeError('FolderArtwork requires quality="thumbnail" or quality="full"')
  }
  const explicit = folder?.artwork_path
    ? (api.isElectron ? api.fileURL(folder.artwork_path) : api.folderArtworkURL(folder.artwork_path))
    : null
  const covers = explicit ? [] : (Array.isArray(folder?.artwork_tracks) ? folder.artwork_tracks : [])
    .filter(track => {
      const { thumbnail, full } = trackArtworkSources(track)
      return Boolean(thumbnail || full)
    })
    .slice(0, 4)

  if (explicit) return <FadeImg src={explicit} alt="" className={`h-full w-full object-cover ${className}`} />
  if (!covers.length) return null
  if (covers.length === 1) return <LibraryCoverArt track={covers[0]} quality={quality} className={`h-full w-full object-cover ${className}`} />

  return (
    <div className={`grid h-full w-full overflow-hidden ${covers.length === 2 ? 'grid-cols-2 grid-rows-1' : 'grid-cols-2 grid-rows-2'} ${className}`}>
      {covers.map((track, index) => (
        <div key={(track.id || track.artwork_path || track.artwork_url || index) + ':' + index}
          className="relative h-full w-full min-h-0 min-w-0 overflow-hidden">
          <LibraryCoverArt track={track} quality={quality} className="h-full w-full object-cover" />
        </div>
      ))}
    </div>
  )
}
