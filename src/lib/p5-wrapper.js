function getP5Base() {
  if (typeof globalThis !== 'undefined' && typeof globalThis.p5 === 'function') {
    return globalThis.p5
  }
  return class MissingP5 {
    constructor() {
      throw new Error('p5.js is not loaded in this environment.')
    }
  }
}

export default class P5 {
  constructor({
    width = window.innerWidth,
    height = window.innerHeight,
    mode = 'P2D',
  } = {}) {
    const BaseP5 = getP5Base()
    const instance = new BaseP5((p) => {
      p.setup = () => {
        p.createCanvas(width, height, p[mode])
      }
      p.draw = () => {}
    }, 'hydra-ui')

    instance.width = width
    instance.height = height
    instance.mode = mode
    if (instance.canvas) {
      instance.canvas.style.position = 'absolute'
      instance.canvas.style.top = '0px'
      instance.canvas.style.left = '0px'
      instance.canvas.style.zIndex = -1
    }
    instance.show = () => {
      if (instance.canvas) instance.canvas.style.visibility = 'visible'
    }
    instance.hide = () => {
      if (instance.canvas) instance.canvas.style.visibility = 'hidden'
    }
    instance.clear = () => {
      if (instance.drawingContext && instance.canvas) {
        instance.drawingContext.clearRect(0, 0, instance.canvas.width, instance.canvas.height)
      }
    }
    return instance
  }
}
