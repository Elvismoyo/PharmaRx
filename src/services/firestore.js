import { collection, doc, getDoc, getFirestore, onSnapshot, query, where } from 'firebase/firestore'
import app from '../firebase.js'

const db = getFirestore(app)

export async function lookup(uid) {
  const snap = await getDoc(doc(db, 'users', uid))
  return snap.exists() ? snap.data() : null
}

export function listen([path, field, value], receive, fail) {
  const scoped = query(collection(db, path), where(field, '==', value))
  return onSnapshot(
    scoped,
    (snap) => {
      // The document path is the identifier for API writes, even if a
      // record also contains a legacy field named "id".
      receive(snap.docs.map((row) => ({ ...row.data(), id: row.id })))
    },
    fail,
  )
}
