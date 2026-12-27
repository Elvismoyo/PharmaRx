// A single bounded board gives all three test roles one consistent snapshot.
// The document path is a server constant. No request supplies a Firestore path.
export const boardPath = 'pharmarxShowcases/portal-v1'
export const previewFields = ['revision', 'sessions', 'version']
export const encode = (board) => ({
  version: board.version,
  revision: board.revision,
  generation: board.generation,
  sessions: JSON.stringify(board.sessions),
  payload: JSON.stringify({ data: board.data, receipts: board.receipts }),
})
export function decode(doc, partial = false) {
  if (doc?.version !== 1 || !Number.isSafeInteger(doc.revision))
    throw Error('Incompatible test workspace')
  const sessions = JSON.parse(doc.sessions)
  if (!sessions.patient || !sessions.tech || !sessions.pharmacist) throw Error('Invalid sessions')
  return {
    version: 1,
    revision: doc.revision,
    sessions,
    ...(!partial && { generation: doc.generation, ...JSON.parse(doc.payload) }),
  }
}

// Express and Cloud Functions use the Admin SDK with Application Default Credentials.
export function adminStore(db) {
  // The public Firebase sandbox cannot view or reset the private host's board.
  const ref = db.doc('pharmarxShowcases/firebase-v1')
  return {
    async read(partial = false) {
      const doc = partial ? (await db.getAll(ref, { fieldMask: previewFields }))[0] : await ref.get()
      return doc.exists ? { board: decode(doc.data(), partial), stamp: doc.updateTime } : null
    },
    async write(stamp, board) {
      try {
        if (!stamp) await ref.create(encode(board))
        else await ref.update(encode(board), { lastUpdateTime: stamp })
        return true
      } catch (error) {
        if ([5, 6, 9, 10].includes(error.code)) return false
        throw error
      }
    },
  }
}
