'use strict'

const { spawn } = require('child_process')
const { findFfmpeg } = require('./ipc/tools')

const REPLAY_GAIN_TARGET_LUFS = -18

function parseIntegratedLoudness(stderr) {
  const match = String(stderr).match(/(?:^|\n)\s*I:\s*(-?(?:\d+(?:\.\d+)?|inf))\s+LUFS\b/i)
  if (!match) return null
  const value = Number.parseFloat(match[1])
  return Number.isFinite(value) ? value : null
}

function replayGainForLoudness(loudness) {
  if (!Number.isFinite(loudness)) return null
  const gain = REPLAY_GAIN_TARGET_LUFS - loudness
  return Math.round(gain * 10) / 10
}

async function calculateReplayGain(filePath) {
  const ffmpeg = findFfmpeg()
  if (!ffmpeg || !filePath) return null

  return new Promise(resolve => {
    let stderr = ''
    let settled = false
    let child
    try {
      child = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-i', filePath,
        '-filter_complex', 'ebur128=peak=true', '-f', 'null', '-'], {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      })
    } catch {
      resolve(null)
      return
    }
    const finish = value => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      finish(null)
    }, 120000)
    child.stderr.on('data', chunk => {
      stderr += chunk
      if (stderr.length > 512 * 1024) stderr = stderr.slice(-512 * 1024)
    })
    child.on('error', () => finish(null))
    child.on('close', code => finish(code === 0 ? replayGainForLoudness(parseIntegratedLoudness(stderr)) : null))
  })
}

module.exports = { calculateReplayGain, parseIntegratedLoudness, replayGainForLoudness }
