// Minimal WebGL2 helpers: programs with introspected uniforms, float render targets,
// and a full-screen-triangle pass runner.

const FULLSCREEN_VS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

export const GLSL_HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export class GLContext {
  constructor(canvas, opts = {}) {
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false,
      preserveDrawingBuffer: !!opts.preserveDrawingBuffer, alpha: false });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float is required.');
    this.floatBlend = !!gl.getExtension('EXT_float_blend');
    this.gl = gl;
    this.canvas = canvas;

    this.quadVAO = gl.createVertexArray();
    gl.bindVertexArray(this.quadVAO);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  shader(type, src) {
    const gl = this.gl;
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      const numbered = src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
      throw new Error(`Shader compile error:\n${log}\n${numbered}`);
    }
    return s;
  }

  /** Compile a program. Fragment-only programs get the full-screen-triangle vertex shader. */
  program(fragSrc, vertSrc = FULLSCREEN_VS) {
    const gl = this.gl;
    const prog = gl.createProgram();
    gl.attachShader(prog, this.shader(gl.VERTEX_SHADER, vertSrc));
    gl.attachShader(prog, this.shader(gl.FRAGMENT_SHADER, fragSrc));
    gl.bindAttribLocation(prog, 0, 'a_pos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Program link error: ${gl.getProgramInfoLog(prog)}`);
    const uniforms = {};
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    let unit = 0;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i);
      const name = info.name.replace(/\[0\]$/, '');
      const u = { loc: gl.getUniformLocation(prog, info.name), type: info.type, size: info.size };
      if (info.type === gl.SAMPLER_2D) u.unit = unit++;
      uniforms[name] = u;
    }
    return { prog, uniforms };
  }

  setUniforms(p, values) {
    const gl = this.gl;
    for (const [name, v] of Object.entries(values)) {
      const u = p.uniforms[name];
      if (!u) continue; // uniform optimized away by the compiler
      switch (u.type) {
        case gl.FLOAT: u.size > 1 ? gl.uniform1fv(u.loc, v) : gl.uniform1f(u.loc, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
        case gl.INT: case gl.BOOL: u.size > 1 ? gl.uniform1iv(u.loc, v) : gl.uniform1i(u.loc, v); break;
        case gl.INT_VEC2: gl.uniform2iv(u.loc, v); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, v); break;
        case gl.SAMPLER_2D:
          gl.activeTexture(gl.TEXTURE0 + u.unit);
          gl.bindTexture(gl.TEXTURE_2D, v.tex ?? v);
          gl.uniform1i(u.loc, u.unit);
          break;
        default: throw new Error(`Unsupported uniform type for ${name}`);
      }
    }
  }

  texture(w, h, { internal = 'RGBA32F', filter = 'NEAREST', wrap = 'CLAMP_TO_EDGE', data = null } = {}) {
    const gl = this.gl;
    const formats = {
      RGBA32F: [gl.RGBA32F, gl.RGBA, gl.FLOAT],
      RGBA16F: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT],
      RG32F: [gl.RG32F, gl.RG, gl.FLOAT],
      R32F: [gl.R32F, gl.RED, gl.FLOAT],
      RGBA8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
    };
    const [ifmt, fmt, type] = formats[internal];
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl[filter]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl[filter]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl[wrap]);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl[wrap]);
    return tex;
  }

  /** A render target; `count` > 1 gives multiple color attachments (MRT). */
  target(w, h, opts = {}, count = 1) {
    const gl = this.gl;
    const texs = [];
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    for (let i = 0; i < count; i++) {
      const t = this.texture(w, h, opts);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
      texs.push(t);
    }
    gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`Framebuffer incomplete: ${status}`);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex: texs[0], texs, w, h };
  }

  deleteTarget(t) {
    if (!t) return;
    const gl = this.gl;
    gl.deleteFramebuffer(t.fbo);
    for (const x of t.texs) gl.deleteTexture(x);
  }

  bindTarget(target) {
    const gl = this.gl;
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  /** Run a full-screen pass of program `p` into `target` (null = canvas). */
  run(p, target, uniforms = {}, viewport = null) {
    const gl = this.gl;
    this.bindTarget(target);
    if (viewport) gl.viewport(...viewport);
    gl.useProgram(p.prog);
    this.setUniforms(p, uniforms);
    gl.bindVertexArray(this.quadVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  readFloat(target, attachment = 0, x = 0, y = 0, w = target.w, h = target.h) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT0 + attachment);
    const out = new Float32Array(w * h * 4);
    gl.readPixels(x, y, w, h, gl.RGBA, gl.FLOAT, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return out;
  }
}
