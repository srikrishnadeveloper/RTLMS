// One-time migration: normalize log_entries.application_id/server_id from
// 24-hex strings to ObjectId. Before the write-path fix (2026-12-19), UI-generated
// logs stored these as strings while seed/ticker logs used ObjectId — the same
// logical entity grouped twice in aggregations. Idempotent: strings that are not
// valid ObjectId hex are left untouched.
// Run: node normalize-log-refs.js  (MONGO_URI env, default mongodb://localhost:28000)
import { MongoClient, ObjectId } from 'mongodb';

const mc = new MongoClient(process.env.MONGO_URI || 'mongodb://localhost:28000');
await mc.connect();
const col = mc.db('rtlms').collection('log_entries');
let fixed = { application_id: 0, server_id: 0 };
for (const field of ['application_id', 'server_id']) {
  const cursor = col.find({ [field]: { $type: 'string' } });
  for await (const doc of cursor) {
    const v = doc[field];
    if (v && ObjectId.isValid(v) && v.length === 24) {
      await col.updateOne({ _id: doc._id }, { $set: { [field]: new ObjectId(v) } });
      fixed[field]++;
    }
  }
}
console.log(`normalized: application_id ${fixed.application_id}, server_id ${fixed.server_id}`);
await mc.close();
