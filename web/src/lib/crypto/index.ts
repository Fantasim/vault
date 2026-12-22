// Public API of the browser's locking code. WebCrypto only; see docs/PROTOCOL.md.

export { b64u } from './b64u'
export {
  CS,
  OVERHEAD,
  MAX_FILE,
  THUMB_MAX_BYTES,
  THUMB_MAX_SIDE,
  chunkCount,
  sizeCt,
  plainChunkLen,
  ctChunkLen,
} from './constants'
export {
  createAccount,
  startLogin,
  changePassword,
  createDeviceLink,
  openDeviceLink,
  DEVICE_SECRET_LEN,
  foldUsername,
  normalizePassword,
  VaultCryptoError,
  type Kdf,
  type SessionKeys,
} from './account'
export { saveKeys, loadKeys, clearKeys, clearLocalData, onClearLocalData, storedKeyOwners } from './keystore'
export {
  evaluatePassword,
  preparePasswordCheck,
  isPasswordCheckReady,
  MIN_PASSWORD_LENGTH,
  type PasswordCheck,
  type PasswordLevel,
  type PasswordLabel,
} from './password'
export {
  newFileKeyBytes,
  importFileKey,
  encryptFileKey,
  decryptFileKey,
  fileKeyForServer,
  encryptMeta,
  decryptMeta,
  encryptFolderName,
  decryptFolderName,
  encryptChunk,
  encryptChunkParts,
  decryptChunk,
  encryptLightChunkParts,
  decryptLightChunk,
  encryptThumb,
  decryptThumb,
  pad64,
  type FileMeta,
  type SealedParts,
} from './format'
export { fingerprint, fingerprintFromHashes, type FingerprintOptions } from './fingerprint'
export { createSlots, hashConcurrency, type Slots } from './slots'
export {
  SHARE_SECRET_LEN,
  createShareKeys,
  openOwnerWrap,
  openShareLink,
  wrapFileKeyForShare,
  openShareFileKey,
  sealShareMeta,
  openShareMeta,
  sealShareTitle,
  openShareTitle,
  parseShareFragment,
  type ShareKeys,
  type ShareMeta,
} from './share'
