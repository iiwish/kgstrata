import type { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'

// 各级高斯模糊只差采样对数和系数。数组用同一个上限，让所有级别共用一个程序；
// 每级仍按自己的对数采样，不给分辨率最高的层多做纹理读取。
const blur = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D colorTexture;
  uniform vec2 invSize;
  uniform vec2 direction;
  uniform float centerWeight;
  uniform float gaussianOffsets[KERNEL_PAIRS];
  uniform float gaussianWeights[KERNEL_PAIRS];
  uniform int uPairs;
  void main() {
    vec3 sum = texture2D(colorTexture, vUv).rgb * centerWeight;
    for (int i = 0; i < KERNEL_PAIRS; i++) {
      if (i >= uPairs) break;
      vec2 offset = direction * invSize * gaussianOffsets[i];
      sum += (texture2D(colorTexture, vUv + offset).rgb
            + texture2D(colorTexture, vUv - offset).rgb) * gaussianWeights[i];
    }
    gl_FragColor = vec4(sum, 1.0);
  }`

export function shareBlurProgram(pass: UnrealBloomPass) {
  const levels = pass.separableBlurMaterials
  // 旧版 three 的模糊核接口不同，整套保留原生实现。
  if (!levels?.length || !levels.every(({ defines, uniforms: u }) => {
    const n = defines?.KERNEL_PAIRS
    return typeof n === 'number' && Number.isInteger(n) && n > 0 && u.centerWeight && u.invSize && u.direction && u.colorTexture
      && u.gaussianOffsets?.value?.length === n && u.gaussianWeights?.value?.length === n
  })) return
  const max = Math.max(...levels.map((m) => m.uniforms.gaussianWeights.value.length))
  for (const m of levels) {
    m.uniforms.uPairs = { value: m.defines.KERNEL_PAIRS }
    for (const key of ['gaussianOffsets', 'gaussianWeights']) {
      const padded = new Float32Array(max)
      padded.set(m.uniforms[key].value)
      m.uniforms[key].value = padded
    }
    m.defines.KERNEL_PAIRS = max
    m.fragmentShader = blur
  }
}
