/**
 * Curved Image Tracking Prototype
 * Pipeline: ORB features -> match ref to frame -> map ref 2D to cylinder 3D -> PnP -> pose -> Babylon
 */

const CONFIG = {
  referenceImage: './reference.png',
  radius: 0.037,
  height: 0.10,
  refWidth: 12,
  refHeight: 10,
  minMatches: 6,
  processScale: 0.5,
  fovDeg: 65,
}

let cvReady = false
let refKeypoints = null
let refDescriptors = null
let refPoints2D = []
let refPoints3D = []
let orb = null
let matcher = null
let video = null
let canvas = null
let captureCanvas = null
let captureCtx = null
let engine = null
let scene = null
let modelRoot = null
let cameraMatrix = null
let lastPose = null
let lostFrames = 0
const LOST_THRESHOLD = 10

const statusEl = document.getElementById('status')
function setStatus(msg) {
  statusEl.textContent = msg
  console.log('[AR]', msg)
}

function onOpenCvReady() {
  cvReady = true
  setStatus('OpenCV loaded')
  init()
}

function init() {
  if (!cvReady || !window.cv) {
    setStatus('Waiting for OpenCV...')
    return
  }
  canvas = document.getElementById('output')
  loadReference()
}

function loadReference() {
  setStatus('Loading reference image...')
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.onload = () => {
    const refCanvas = document.createElement('canvas')
    refCanvas.width = img.width
    refCanvas.height = img.height
    const refCtx = refCanvas.getContext('2d')
    refCtx.drawImage(img, 0, 0)
    processReference(refCanvas)
  }
  img.onerror = () => setStatus('Error loading reference')
  img.src = CONFIG.referenceImage
}

function processReference(refCanvas) {
  try {
    const src = cv.imread(refCanvas)
    const gray = new cv.Mat()
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    orb = new cv.ORB_create(500)
    const kp = new cv.KeyPointVector()
    const desc = new cv.Mat()
    orb.detectAndCompute(gray, new cv.Mat(), kp, desc)
    refKeypoints = kp
    refDescriptors = desc
    src.delete()
    gray.delete()

    const arcLen = (CONFIG.refWidth / 100) / CONFIG.radius
    const H = CONFIG.height
    const W = refCanvas.width
    const Hp = refCanvas.height

    refPoints2D = []
    refPoints3D = []
    for (let i = 0; i < refKeypoints.size(); i++) {
      const kp = refKeypoints.get(i)
      const x = kp.pt.x
      const y = kp.pt.y
      const theta = (x / W - 0.5) * arcLen
      const x3 = CONFIG.radius * Math.sin(theta)
      const z3 = -CONFIG.radius * Math.cos(theta)
      const y3 = (0.5 - y / Hp) * H
      refPoints2D.push([x, y])
      refPoints3D.push([x3, y3, z3])
    }
    matcher = new cv.BFMatcher(cv.NORM_HAMMING, false)
    setStatus('Reference ready — starting camera...')
    startCamera()
  } catch (e) {
    setStatus('Error: ' + e.message)
    console.error(e)
  }
}

function startCamera() {
  video = document.createElement('video')
  video.autoplay = true
  video.playsInline = true
  video.style.display = 'none'
  document.body.appendChild(video)

  navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    .then((stream) => {
      video.srcObject = stream
      video.onloadedmetadata = () => {
        video.play()
        setupBabylon()
        requestAnimationFrame(processFrame)
      }
    })
    .catch(() => setStatus('Camera access denied'))
}

function setupBabylon() {
  engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: true })
  const scene = new BABYLON.Scene(engine)
  scene.autoClear = true
  scene.clearColor = new BABYLON.Color4(0.1, 0.1, 0.1, 1)
  new BABYLON.HemisphericLight('hemi', new BABYLON.Vector3(0, 1, 0), scene)
  const dirLight = new BABYLON.DirectionalLight('dir', new BABYLON.Vector3(1, -2, 1), scene)
  dirLight.intensity = 0.6

  const cam = new BABYLON.FreeCamera('cam', new BABYLON.Vector3(0, 0, 0), scene)
  cam.minZ = 0.01
  cam.maxZ = 100
  cam.setTarget(new BABYLON.Vector3(0, 0, 1))
  setCameraProjection(cam, video.videoWidth, video.videoHeight)
  scene.activeCamera = cam

  const videoTexture = new BABYLON.VideoTexture('video', video, scene)
  const aspect = video.videoWidth / video.videoHeight
  const fovRad = (CONFIG.fovDeg * Math.PI) / 180
  const h = 2 * Math.tan(fovRad / 2)
  const w = h * aspect
  const bg = BABYLON.MeshBuilder.CreatePlane('bg', { width: w, height: h }, scene)
  const mat = new BABYLON.StandardMaterial('bgMat', scene)
  mat.emissiveTexture = videoTexture
  mat.disableLighting = true
  mat.backFaceCulling = false
  bg.material = mat
  bg.position.z = 1
  bg.renderingGroupId = 0

  BABYLON.SceneLoader.ImportMeshAsync('', './', 'model.glb', scene).then((result) => {
    modelRoot = new BABYLON.TransformNode('model-root', scene)
    result.meshes.forEach(m => {
      if (!m.parent) m.parent = modelRoot
      m.renderingGroupId = 1
    })
    modelRoot.scaling = new BABYLON.Vector3(0.1, 0.1, 0.1)
    modelRoot.setEnabled(false)
    setStatus('Model loaded — point camera at jar label')
  }).catch((e) => setStatus('Model error: ' + e.message))

  window._scene = scene
  window._camera = cam
  engine.runRenderLoop(() => scene.render())
  window.addEventListener('resize', () => engine.resize())
}

function processFrame() {
  if (!video || video.readyState < 2 || !refKeypoints || !refDescriptors) {
    requestAnimationFrame(processFrame)
    return
  }

  const w = video.videoWidth
  const h = video.videoHeight
  if (!w || !h) {
    requestAnimationFrame(processFrame)
    return
  }

  if (!canvas.width) {
    canvas.width = w
    canvas.height = h
  }

  if (!captureCanvas) {
    captureCanvas = document.createElement('canvas')
    captureCanvas.id = 'capture'
    captureCanvas.width = w
    captureCanvas.height = h
    captureCtx = captureCanvas.getContext('2d')
  }
  captureCtx.drawImage(video, 0, 0, w, h)

  const scale = CONFIG.processScale
  const sw = Math.floor(w * scale)
  const sh = Math.floor(h * scale)

  try {
    const src = cv.imread(captureCanvas)
    const small = new cv.Mat()
    cv.resize(src, small, new cv.Size(sw, sh))
    const gray = new cv.Mat()
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY)

    const kpFrame = new cv.KeyPointVector()
    const descFrame = new cv.Mat()
    orb.detectAndCompute(gray, new cv.Mat(), kpFrame, descFrame)

    const matches = new cv.DMatchVector()
    matcher.match(refDescriptors, descFrame, matches)

    const good = []
    const matchList = []
    for (let i = 0; i < matches.size(); i++) matchList.push(matches.get(i))
    matchList.sort((a, b) => a.distance - b.distance)
    const distThresh = Math.min(50, matchList[Math.min(20, matchList.length - 1)]?.distance * 1.5 || 50)
    for (const m of matchList) {
      if (m.distance < distThresh) good.push(m)
    }

    const objPts = []
    const imgPts = []
    for (const m of good.slice(0, 20)) {
      const refIdx = m.queryIdx
      const frameIdx = m.trainIdx
      if (refIdx >= refPoints3D.length || frameIdx >= kpFrame.size()) continue
      objPts.push(refPoints3D[refIdx])
      const fp = kpFrame.get(frameIdx).pt
      imgPts.push([fp.x / scale, fp.y / scale])
    }

    src.delete()
    small.delete()
    gray.delete()
    kpFrame.delete()
    descFrame.delete()
    matches.delete()

    if (good.length >= CONFIG.minMatches && objPts.length >= 4 && imgPts.length >= 4) {
      const K = getCameraMatrix(w, h)
      const result = solvePnP(objPts, imgPts, K)
      if (result) {
        lastPose = result
        lostFrames = 0
        applyPose(result)
        if (modelRoot) modelRoot.setEnabled(true)
      }
    } else {
      lostFrames++
      if (lostFrames > LOST_THRESHOLD && modelRoot) modelRoot.setEnabled(false)
    }
  } catch (e) {
    console.error(e)
  }

  requestAnimationFrame(processFrame)
}

function getCameraMatrix(w, h) {
  const fovRad = (CONFIG.fovDeg * Math.PI) / 180
  const f = (w / 2) / Math.tan(fovRad / 2)
  return [f, 0, w / 2, 0, f, h / 2, 0, 0, 1]
}

function setCameraProjection(cam, w, h) {
  const fovRad = (CONFIG.fovDeg * Math.PI) / 180
  const f = (w / 2) / Math.tan(fovRad / 2)
  const near = 0.01, far = 100
  const cx = w / 2, cy = h / 2
  const proj = [
    2 * f / w, 0, 0, 0,
    0, 2 * f / h, 0, 0,
    1 - 2 * cx / w, 2 * cy / h - 1, -(far + near) / (far - near), -1,
    0, 0, -2 * far * near / (far - near), 0
  ]
  cam.customProjectionMatrix = BABYLON.Matrix.FromArray(proj)
}

function applyPose(result) {
  const cam = window._camera
  const root = modelRoot
  if (!cam || !root) return

  const t = result.tvec
  const R = result.R
  // OpenCV: X right, Y down, Z into scene. Babylon: X right, Y up, Z from cam (left-handed)
  root.position.set(t[0], -t[1], -t[2])
  const m = BABYLON.Matrix.FromValues(
    R[0][0], -R[1][0], -R[2][0], 0,
    R[0][1], -R[1][1], -R[2][1], 0,
    R[0][2], -R[1][2], -R[2][2], 0,
    0, 0, 0, 1
  )
  root.rotationQuaternion = BABYLON.Quaternion.FromRotationMatrix(m)
}

function solvePnP(objectPoints, imagePoints, cameraMatrix) {
  const n = Math.min(objectPoints.length, imagePoints.length)
  if (n < 4) return null

  const K = cameraMatrix
  const fx = K[0], fy = K[4], cx = K[2], cy = K[5]

  const A = []
  for (let i = 0; i < n; i++) {
    const X = objectPoints[i][0], Y = objectPoints[i][1], Z = objectPoints[i][2]
    const u = imagePoints[i][0], v = imagePoints[i][1]
    const u_n = (u - cx) / fx, v_n = (v - cy) / fy
    A.push(
      [0, 0, 0, 0, -X, -Y, -Z, -1, v_n * X, v_n * Y, v_n * Z, v_n],
      [X, Y, Z, 1, 0, 0, 0, 0, -u_n * X, -u_n * Y, -u_n * Z, -u_n]
    )
  }

  const cols = 12
  let v = new Array(cols).fill(0)
  v[cols - 1] = 1
  for (let iter = 0; iter < 80; iter++) {
    const AtA = new Array(cols * cols).fill(0)
    for (let i = 0; i < A.length; i++) {
      for (let j = 0; j < cols; j++) {
        for (let k = 0; k < cols; k++) AtA[j * cols + k] += A[i][j] * A[i][k]
      }
    }
    let w = new Array(cols).fill(0)
    for (let j = 0; j < cols; j++) {
      for (let k = 0; k < cols; k++) w[j] += AtA[j * cols + k] * v[k]
    }
    let norm = Math.sqrt(w.reduce((s, x) => s + x * x, 0)) || 1
    for (let j = 0; j < cols; j++) v[j] = w[j] / norm
  }

  const P = [
    [v[0], v[1], v[2], v[3]],
    [v[4], v[5], v[6], v[7]],
    [v[8], v[9], v[10], v[11]]
  ]

  const Kinv = [
    [1 / fx, 0, -cx / fx],
    [0, 1 / fy, -cy / fy],
    [0, 0, 1]
  ]
  const Rt = matMul3x4(Kinv, P)
  const R = [Rt[0].slice(0, 3), Rt[1].slice(0, 3), Rt[2].slice(0, 3)]
  const t = [Rt[0][3], Rt[1][3], Rt[2][3]]

  const [U, , Vt] = svd3(R)
  let R_corrected = matMul3x3(U, transpose3(Vt))
  const det = R_corrected[0][0] * (R_corrected[1][1] * R_corrected[2][2] - R_corrected[1][2] * R_corrected[2][1])
    - R_corrected[0][1] * (R_corrected[1][0] * R_corrected[2][2] - R_corrected[1][2] * R_corrected[2][0])
    + R_corrected[0][2] * (R_corrected[1][0] * R_corrected[2][1] - R_corrected[1][1] * R_corrected[2][0])
  if (det < 0) {
    R_corrected[0][0] *= -1
    R_corrected[1][0] *= -1
    R_corrected[2][0] *= -1
  }

  return { R: R_corrected, tvec: t }
}

function matMul3x4(A, B) {
  const out = [[], [], []]
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      out[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j]
    }
  }
  return out
}

function matMul3x3(A, B) {
  const out = [[], [], []]
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j]
    }
  }
  return out
}

function transpose3(M) {
  return [[M[0][0], M[1][0], M[2][0]], [M[0][1], M[1][1], M[2][1]], [M[0][2], M[1][2], M[2][2]]]
}

function svd3(M) {
  const MtM = matMul3x3(transpose3(M), M)
  const { vectors } = jacobi3(MtM)
  const V = transpose3(vectors)
  const U = []
  for (let j = 0; j < 3; j++) {
    const col = [
      M[0][0] * V[0][j] + M[0][1] * V[1][j] + M[0][2] * V[2][j],
      M[1][0] * V[0][j] + M[1][1] * V[1][j] + M[1][2] * V[2][j],
      M[2][0] * V[0][j] + M[2][1] * V[1][j] + M[2][2] * V[2][j]
    ]
    const n = Math.sqrt(col.reduce((s, c) => s + c * c, 0)) || 1
    U.push(col.map(c => c / n))
  }
  return [transpose3(U), [], V]
}

function jacobi3(A, maxIter = 50) {
  let V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const Ac = A.map(r => [...r])
  for (let iter = 0; iter < maxIter; iter++) {
    let maxOff = 0, p = 0, q = 1
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      if (Math.abs(Ac[i][j]) > maxOff) { maxOff = Math.abs(Ac[i][j]); p = i; q = j }
    }
    if (maxOff < 1e-10) break
    const tau = (Ac[q][q] - Ac[p][p]) / (2 * Ac[p][q])
    const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau))
    const c = 1 / Math.sqrt(1 + t * t), s = t * c
    for (let i = 0; i < 3; i++) {
      const ap = Ac[p][i], aq = Ac[q][i]
      Ac[p][i] = c * ap - s * aq
      Ac[q][i] = s * ap + c * aq
    }
    for (let i = 0; i < 3; i++) {
      const ap = Ac[i][p], aq = Ac[i][q]
      Ac[i][p] = c * ap - s * aq
      Ac[i][q] = s * ap + c * aq
    }
    for (let i = 0; i < 3; i++) {
      const vp = V[i][p], vq = V[i][q]
      V[i][p] = c * vp - s * vq
      V[i][q] = s * vp + c * vq
    }
  }
  return { values: [Ac[0][0], Ac[1][1], Ac[2][2]], vectors: transpose3(V) }
}
