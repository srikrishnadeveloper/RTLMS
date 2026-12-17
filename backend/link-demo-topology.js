/**
 * link-demo-topology.js
 * Links the seeded demo applications to plausible infrastructure using the
 * current database IDs. Unlike the older reseed script, this does not depend
 * on hard-coded ObjectIds, so it can be rerun after a fresh seed.
 *
 * Run once after seeding the base demo data:
 *   MONGO_URI=mongodb://localhost:28000 node link-demo-topology.js
 */
import { MongoClient } from 'mongodb';

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:28000';
const DB_NAME = process.env.DB_NAME || 'rtlms';

const PREFERRED = {
  APIGateway: ['prod-server-01', 'prod-server-02'],
  UserAuth: ['prod-server-01', 'prod-db-01'],
  PaymentService: ['prod-server-02', 'prod-db-01'],
  ProductCatalog: ['prod-server-01', 'edge-cache-01'],
  NotificationEngine: ['prod-server-02', 'staging-node-01'],
  RecommendationEngine: ['prod-server-01', 'prod-db-01'],
};

async function main() {
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  const db = client.db(DB_NAME);
  const apps = await db.collection('applications').find().sort({ app_name: 1 }).toArray();
  const servers = await db.collection('servers').find().sort({ hostname: 1 }).toArray();

  if (!apps.length || !servers.length) {
    console.error('No applications or servers found; seed the base demo data first.');
    process.exitCode = 1;
    await client.close();
    return;
  }

  const byHostname = new Map(servers.map(server => [server.hostname, server]));
  let linked = 0;

  for (const [index, app] of apps.entries()) {
    const preferred = (PREFERRED[app.app_name] || [])
      .map(hostname => byHostname.get(hostname))
      .filter(Boolean);
    const fallback = [servers[index % servers.length], servers[(index + 2) % servers.length]];
    const chosen = [...preferred, ...fallback]
      .filter((server, position, all) => all.findIndex(item => item._id.toString() === server._id.toString()) === position)
      .slice(0, 2);

    await db.collection('applications').updateOne(
      { _id: app._id },
      { $set: { server_ids: chosen.map(server => server._id) } }
    );
    linked += chosen.length;
  }

  console.log(`Linked ${apps.length} applications to ${linked} server placements.`);
  await client.close();
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
