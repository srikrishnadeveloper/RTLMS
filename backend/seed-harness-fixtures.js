/**
 * seed-harness-fixtures.js
 * Builds a realistic local verification topology: applications, servers,
 * correct inverse linkage, and time-spread log entries across all levels.
 * Idempotent: wipes only the collections it owns (applications, servers,
 * log_entries, alerts) — never run against production data.
 * Usage: node seed-harness-fixtures.js
 */
import { MongoClient, ObjectId } from 'mongodb';

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:28000';
const DB_NAME = 'rtlms';

const APPS = [
  { app_name: 'PaymentService', environment: 'production', tech_stack: 'Java/Spring Boot', port: 8082, team: 'payments',
    description: 'Handles card, wallet and BNPL transactions with PCI-DSS compliance.' },
  { app_name: 'UserAuth', environment: 'production', tech_stack: 'Go/Gin', port: 8083, team: 'identity',
    description: 'OAuth2 / OIDC provider; issues JWTs and manages MFA for all services.' },
  { app_name: 'OrderManagement', environment: 'production', tech_stack: 'Java/Spring Boot', port: 8087, team: 'commerce',
    description: 'Manages order lifecycle from placement through fulfilment and returns.' },
  { app_name: 'InventorySync', environment: 'production', tech_stack: 'Node.js/NestJS', port: 8091, team: 'commerce',
    description: 'Keeps warehouse stock levels consistent across sales channels.' },
  { app_name: 'NotificationHub', environment: 'staging', tech_stack: 'Python/FastAPI', port: 8095, team: 'engagement',
    description: 'Email, SMS and push fan-out with per-channel retry policies.' },
];

const SERVERS = [
  { hostname: 'prod-core-01', environment: 'production', status: 'active', instance_type: 'c5.2xlarge', role: 'application', region: 'ap-south-1a' },
  { hostname: 'prod-core-02', environment: 'production', status: 'active', instance_type: 'c5.2xlarge', role: 'application', region: 'ap-south-1b' },
  { hostname: 'prod-db-01', environment: 'production', status: 'active', instance_type: 'r5.xlarge', role: 'database', region: 'ap-south-1a' },
  { hostname: 'prod-edge-01', environment: 'production', status: 'degraded', instance_type: 't3.large', role: 'edge', region: 'ap-south-1a' },
  { hostname: 'staging-01', environment: 'staging', status: 'active', instance_type: 't3.medium', role: 'application', region: 'ap-south-1a' },
];

const MESSAGES = {
  ERROR: [
    'Connection pool exhausted: timeout acquiring connection after 30000ms',
    'NullPointerException in TransactionValidator.validate() line 142',
    'Downstream dependency returned 503: retry budget exhausted',
    'Deadlock detected in order-processing pipeline, victim transaction rolled back',
    'TLS handshake failure with upstream certificate expiring',
  ],
  WARN: [
    'Response time p99 exceeded 800ms threshold for the last 5 minutes',
    'Retrying idempotent operation after transient failure (attempt 2/3)',
    'Memory usage at 82% of container limit',
    'Deprecated API version v1 called by legacy client',
  ],
  INFO: [
    'Health check passed for all downstream dependencies',
    'Configuration reloaded successfully',
    'Scheduled compaction completed in 4.2s',
    'New client connection established',
  ],
  DEBUG: [
    'Cache hit ratio 94.2% over the last minute',
    'Query planner selected index ix_timestamp for scan',
  ],
};

const rand = arr => arr[Math.floor(Math.random() * arr.length)];

(async () => {
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  const db = client.db(DB_NAME);

  await Promise.all(['applications', 'servers', 'log_entries', 'alerts'].map(c => db.collection(c).deleteMany({})));

  const serverIds = SERVERS.map(() => new ObjectId());
  const servers = SERVERS.map((s, i) => ({ ...s, _id: serverIds[i], created_at: new Date(), updated_at: new Date() }));

  const appIds = APPS.map(() => new ObjectId());
  const apps = APPS.map((a, i) => {
    const linked = i === 4 ? [serverIds[4]] : [serverIds[0], serverIds[1], ...(i % 2 ? [serverIds[2]] : [])];
    return { ...a, _id: appIds[i], server_ids: linked, created_at: new Date(), updated_at: new Date() };
  });

  for (const app of apps) {
    for (const sid of app.server_ids) {
      const srv = servers.find(s => s._id.equals(sid));
      srv.app_ids = srv.app_ids || [];
      srv.app_ids.push(app._id);
    }
  }

  await db.collection('applications').insertMany(apps);
  await db.collection('servers').insertMany(servers);

  // time-spread logs over 48h with a realistic error cluster on PaymentService
  const logs = [];
  const now = Date.now();
  const hexId = () => Math.random().toString(16).slice(2, 10).toUpperCase();
  let n = 0;
  for (let h = 0; h < 48; h++) {
    for (const [i, app] of apps.entries()) {
      const count = 2 + Math.floor(Math.random() * 4);
      for (let k = 0; k < count; k++) {
        const level = Math.random() < 0.08 ? 'WARN' : Math.random() < 0.75 ? 'INFO' : 'DEBUG';
        const srv = app.server_ids[Math.floor(Math.random() * app.server_ids.length)];
        logs.push({
          log_id: 'LOG-' + hexId(),
          timestamp: new Date(now - h * 3600000 - Math.floor(Math.random() * 3500000)),
          level,
          message: rand(MESSAGES[level]),
          source_ip: '10.0.' + Math.floor(Math.random() * 255) + '.' + Math.floor(Math.random() * 255),
          application_id: app._id,
          server_id: srv,
          stack_trace: null,
          tags: [],
          metadata: {},
        });
        n++;
      }
    }
  }
  // a realistic error storm on PaymentService 6 hours ago — 14 errors in 30 minutes
  const payment = apps[0];
  for (let k = 0; k < 14; k++) {
    logs.push({
      log_id: 'LOG-' + hexId(),
      timestamp: new Date(now - 6 * 3600000 + Math.floor(Math.random() * 1800000)),
      level: 'ERROR',
      message: rand(MESSAGES.ERROR),
      source_ip: '10.0.1.' + Math.floor(Math.random() * 255),
      application_id: payment._id,
      server_id: payment.server_ids[k % payment.server_ids.length],
      stack_trace: 'at com.payments.TxValidator.validate(TxValidator.java:142)\nat com.payments.TxPipeline.process(TxPipeline.java:88)',
      tags: ['payments'],
      metadata: {},
    });
    n++;
  }
  await db.collection('log_entries').insertMany(logs);

  console.log(`Harness fixtures seeded: ${apps.length} apps, ${servers.length} servers, ${n} logs (incl. a 14-error PaymentService cluster 6h ago)`);
  await client.close();
})();
