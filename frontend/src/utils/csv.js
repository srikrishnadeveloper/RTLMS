// RFC 4180 CSV: fields containing commas, quotes or newlines are wrapped in
// quotes with inner quotes doubled. Log messages routinely contain all three.
function csvField(v) {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

export function logsToCsv(logs, apps, servers) {
  const rows = [['timestamp', 'level', 'application', 'server', 'message']]
  for (const l of logs) {
    const appName = apps?.find(a => a._id?.toString() === l.application_id?.toString())?.app_name || ''
    const srvName = servers?.find(s => s._id?.toString() === l.server_id?.toString())?.hostname || ''
    rows.push([
      l.timestamp ? new Date(l.timestamp).toISOString() : '',
      l.level || '',
      appName,
      srvName,
      l.message || '',
    ])
  }
  return rows.map(r => r.map(csvField).join(',')).join('\r\n')
}
