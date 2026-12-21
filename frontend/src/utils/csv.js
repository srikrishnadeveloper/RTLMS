// RFC 4180 CSV: fields containing commas, quotes or newlines are wrapped in
// quotes with inner quotes doubled. RFC quoting alone does not stop spreadsheet
// formula execution, so attacker-influenced operational text beginning with a
// formula marker is neutralized before escaping.
function csvField(v) {
  let s = v == null ? '' : String(v)
  if (/^[=+\-@]/.test(s)) s = "'" + s
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

function csvTimestamp(v) {
  if (!v) return ''
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString()
}

export function logsToCsv(logs, apps, servers) {
  const rows = [['timestamp', 'level', 'application', 'server', 'message']]
  for (const l of logs) {
    const appName = apps?.find(a => a._id?.toString() === l.application_id?.toString())?.app_name || ''
    const srvName = servers?.find(s => s._id?.toString() === l.server_id?.toString())?.hostname || ''
    rows.push([
      csvTimestamp(l.timestamp),
      l.level || '',
      appName,
      srvName,
      l.message || '',
    ])
  }
  return rows.map(r => r.map(csvField).join(',')).join('\r\n')
}
