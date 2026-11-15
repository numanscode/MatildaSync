import React, { useEffect, useRef } from 'react';
import { useCollection } from '../context/CollectionContext';

// Slow-moving blurred procedural silk aura engine
// Renders soft diffused crimson & warm ivory cloud fields throttled for low CPU/GPU overhead
export const GradientShader: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { collection } = useCollection();
  const collectionRef = useRef(collection);

  useEffect(() => {
    collectionRef.current = collection;
  }, [collection]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let animId = 0;
    let gl: WebGLRenderingContext | null = null;
    let isVisible = !document.hidden;
    let lastTime = 0;
    let program: WebGLProgram | null = null;
    let vs: WebGLShader | null = null;
    let fs: WebGLShader | null = null;
    let positionBuffer: WebGLBuffer | null = null;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          isVisible = entry.isIntersecting && !document.hidden;
        });
      },
      { threshold: 0.01 }
    );
    observer.observe(canvas);

    const handleVisibilityChange = () => {
      isVisible = !document.hidden;
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    try {
      gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: false,
        depth: false,
        powerPreference: 'low-power',
      });
    } catch {
      gl = null;
    }

    const resize = () => {
      if (!canvas) return;
      // Low internal resolution looks silk-smooth beneath CSS diffusion blur and keeps GPU/CPU load minimal
      const width = window.innerWidth;
      const height = window.innerHeight;
      const aspect = width / Math.max(1, height);
      const targetW = Math.max(180, Math.min(320, Math.floor(width * 0.25)));
      const targetH = Math.max(140, Math.min(240, Math.floor(targetW / Math.max(0.5, aspect))));

      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      if (gl) {
        gl.viewport(0, 0, canvas.width, canvas.height);
      }
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });

    const onContextLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(animId);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    let start2DFallback = true;

    if (gl) {
      const vsSource = `
        attribute vec2 position;
        varying vec2 vUv;
        void main() {
          vUv = (position + 1.0) * 0.5;
          gl_Position = vec4(position, 0.0, 1.0);
        }
      `;

      const fsSource = `
        precision mediump float;
        varying vec2 vUv;
        uniform float uTime;
        uniform vec2 uResolution;
        uniform float uMenMode;

        // Soft organic procedural silk field
        float field(vec2 p, float t) {
          float n = 0.0;
          n += sin(p.x * 1.35 + t * 0.65) * cos(p.y * 1.15 - t * 0.45);
          n += 0.55 * cos(p.x * 2.1 - p.y * 1.4 + t * 0.52);
          n += 0.35 * sin((p.x + p.y) * 1.7 - t * 0.38);
          return n;
        }

        void main() {
          vec2 uv = gl_FragCoord.xy / uResolution.xy;
          float aspect = uResolution.x / max(1.0, uResolution.y);
          vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

          float t = uTime * 0.055;

          float f1 = field(p * 1.1 + vec2(sin(t * 0.7) * 0.25, cos(t * 0.5) * 0.2), t);
          float f2 = field(p * 0.9 - vec2(cos(t * 0.4) * 0.3, sin(t * 0.6) * 0.25), t * 0.85);

          float silkWave = smoothstep(-0.8, 1.1, f1 * 0.75 + f2 * 0.45);
          float crimsonPool = smoothstep(0.05, 1.15, f2 + sin(p.x * 1.1 - t * 0.3) * 0.35);

          // Women: Warm Ivory + Rose Silk + Diffused Deep Crimson Aura
          vec3 wIvory = vec3(0.969, 0.945, 0.910);      // #F7F1E8
          vec3 wParchment = vec3(0.933, 0.882, 0.824);  // #EEE1D2
          vec3 wCrimson = vec3(0.557, 0.063, 0.145);    // #8E1025
          vec3 wRoseMist = vec3(0.847, 0.678, 0.706);   // Soft silk rose transition

          // Men: Warm Stone + Muted Parchment + Diffused Oxblood Aura
          vec3 mStone = vec3(0.867, 0.839, 0.784);      // #DDD6C8
          vec3 mDeepStone = vec3(0.796, 0.757, 0.686);  // #CBC1AF
          vec3 mOxblood = vec3(0.420, 0.055, 0.118);    // #6B0E1E
          vec3 mPlumMist = vec3(0.686, 0.588, 0.592);

          vec3 base = mix(wIvory, mStone, uMenMode);
          vec3 mid = mix(wParchment, mDeepStone, uMenMode);
          vec3 mist = mix(wRoseMist, mPlumMist, uMenMode);
          vec3 glow = mix(wCrimson, mOxblood, uMenMode);

          vec3 col = mix(base, mid, silkWave * 0.55);
          col = mix(col, mist, smoothstep(0.25, 0.95, silkWave * crimsonPool) * 0.34);
          col = mix(col, glow, pow(crimsonPool, 1.45) * 0.20);

          gl_FragColor = vec4(col, 1.0);
        }
      `;

      const createShader = (type: number, source: string) => {
        const shader = gl!.createShader(type);
        if (!shader) return null;
        gl!.shaderSource(shader, source);
        gl!.compileShader(shader);
        if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) {
          gl!.deleteShader(shader);
          return null;
        }
        return shader;
      };

      vs = createShader(gl.VERTEX_SHADER, vsSource);
      fs = createShader(gl.FRAGMENT_SHADER, fsSource);

      if (vs && fs) {
        program = gl.createProgram();
        if (program) {
          gl.attachShader(program, vs);
          gl.attachShader(program, fs);
          gl.linkProgram(program);

          if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
            start2DFallback = false;
            gl.useProgram(program);

            positionBuffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
            const vertices = new Float32Array([
              -1, -1,
               1, -1,
              -1,  1,
              -1,  1,
               1, -1,
               1,  1,
            ]);
            gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

            const posAttr = gl.getAttribLocation(program, 'position');
            gl.enableVertexAttribArray(posAttr);
            gl.vertexAttribPointer(posAttr, 2, gl.FLOAT, false, 0, 0);

            const uTimeLoc = gl.getUniformLocation(program, 'uTime');
            const uResLoc = gl.getUniformLocation(program, 'uResolution');
            const uMenModeLoc = gl.getUniformLocation(program, 'uMenMode');

            const startTime = performance.now();

            const drawFrame = (time: number) => {
              if (!gl || gl.isContextLost()) return;
              const elapsed = reducedMotion ? 2.5 : (time - startTime) * 0.001;
              gl.uniform1f(uTimeLoc, elapsed);
              gl.uniform2f(uResLoc, canvas.width, canvas.height);
              gl.uniform1f(uMenModeLoc, collectionRef.current === 'men' ? 1.0 : 0.0);
              gl.drawArrays(gl.TRIANGLES, 0, 6);
            };

            drawFrame(startTime);

            if (!reducedMotion) {
              const render = (time: number) => {
                if (isVisible && time - lastTime >= 50) {
                  lastTime = time;
                  drawFrame(time);
                }
                animId = requestAnimationFrame(render);
              };
              animId = requestAnimationFrame(render);
            }
          }
        }
      }
    }

    if (start2DFallback) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        let t = 0;
        const draw2D = () => {
          const w = canvas.width;
          const h = canvas.height;
          const isMen = collectionRef.current === 'men';
          ctx.fillStyle = isMen ? '#DDD6C8' : '#F7F1E8';
          ctx.fillRect(0, 0, w, h);

          const x1 = w * (0.3 + 0.18 * Math.sin(t * 0.7));
          const y1 = h * (0.32 + 0.16 * Math.cos(t * 0.5));
          const g1 = ctx.createRadialGradient(x1, y1, 10, x1, y1, w * 0.58);
          g1.addColorStop(0, isMen ? 'rgba(107, 14, 30, 0.22)' : 'rgba(142, 16, 37, 0.20)');
          g1.addColorStop(0.55, isMen ? 'rgba(175, 150, 150, 0.14)' : 'rgba(216, 173, 180, 0.18)');
          g1.addColorStop(1, 'transparent');
          ctx.fillStyle = g1;
          ctx.fillRect(0, 0, w, h);

          const x2 = w * (0.72 + 0.18 * Math.cos(t * 0.6));
          const y2 = h * (0.68 + 0.16 * Math.sin(t * 0.45));
          const g2 = ctx.createRadialGradient(x2, y2, 10, x2, y2, w * 0.6);
          g2.addColorStop(0, isMen ? 'rgba(107, 14, 30, 0.16)' : 'rgba(142, 16, 37, 0.16)');
          g2.addColorStop(1, 'transparent');
          ctx.fillStyle = g2;
          ctx.fillRect(0, 0, w, h);
        };

        draw2D();

        if (!reducedMotion) {
          const render2D = (time: number) => {
            if (isVisible && time - lastTime >= 60) {
              lastTime = time;
              t += 0.012;
              draw2D();
            }
            animId = requestAnimationFrame(render2D);
          };
          animId = requestAnimationFrame(render2D);
        }
      }
    }

    return () => {
      cancelAnimationFrame(animId);
      observer.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      if (gl) {
        if (positionBuffer) gl.deleteBuffer(positionBuffer);
        if (program) gl.deleteProgram(program);
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
      }
    };
  }, []);

  return (
    <div className="absolute inset-0 w-full h-full pointer-events-none overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        className="w-full h-full pointer-events-none transform-gpu scale-[1.14] blur-[44px] sm:blur-[58px]"
      />
    </div>
  );
};
