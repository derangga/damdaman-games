const FRAG = `precision highp float;
uniform vec2 R; uniform float T;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+17.;a*=.5;}return s/.94;}
void main(){
vec2 p=gl_FragCoord.xy/R*vec2(420.,150.);
float base=37.;
float u=clamp((p.x-50.)/320.,0.,1.);
float H=17.+27.*pow(1.-u,1.2)+104.*exp(-pow((p.x-54.)/30.,2.));
float y=p.y-base,v=y/H;
float w=fbm(vec2(p.x*.05,p.y*.03-T*1.1))-.5;
float x=p.x+w*34.*clamp(v,0.,1.);
float k=fbm(vec2(x*.085,p.y*.036-T*2.1));
float f=1.-v+(k-.5)*2.1;
f*=smoothstep(-10.,2.,y)*smoothstep(12.,44.,p.x)*(1.-smoothstep(350.,392.,p.x))*smoothstep(150.,132.,p.y);
float a=smoothstep(.16,.46,f);
vec3 c=mix(vec3(.45,.02,.01),vec3(.93,.15,.03),smoothstep(.2,.5,f));
c=mix(c,vec3(1.,.52,.08),smoothstep(.45,.85,f));
c=mix(c,vec3(1.,.86,.36),smoothstep(.85,1.25,f));
c=mix(c,vec3(1.,.98,.85),smoothstep(1.3,1.7,f));
vec3 o=c*a;
for(int i=0;i<12;i++){float s=float(i);float l=fract(T*(.22+.2*h(vec2(s,1.)))+h(vec2(s,2.)));
float r=h(vec2(s,3.));vec2 q=vec2(38.+r*r*320.+sin(l*7.+s)*7.,base+8.+l*(62.+46.*(1.-r)));
float g=(1.-l)*smoothstep(2.6,.4,length(p-q));o=mix(o,vec3(1.,.75,.3),g);a=max(a,g);}
gl_FragColor=vec4(o,a);}`

const VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}"

type Fire = {
	/** Slows and stops after a few seconds. */
	readonly once: boolean
	/** One frame and no more, for reduced motion. */
	readonly still: boolean
	readonly scale: number
}

/** Draws the flames on `canvas`, or nothing without WebGL. Returns the cleanup. */
export const startFire = (canvas: HTMLCanvasElement, { once, still, scale }: Fire) => {
	const px = Math.max(1, Math.min(2.4, scale * Math.min(window.devicePixelRatio || 1, 2)))
	canvas.width = Math.round(420 * px)
	canvas.height = Math.round(150 * px)
	const gl = canvas.getContext("webgl", {
		alpha: true,
		premultipliedAlpha: true,
		preserveDrawingBuffer: true,
	})
	const program = gl?.createProgram()
	if (!gl || !program) {
		return () => {}
	}
	for (const [type, source] of [
		[gl.VERTEX_SHADER, VERTEX],
		[gl.FRAGMENT_SHADER, FRAG],
	] as const) {
		const shader = gl.createShader(type)
		if (shader) {
			gl.shaderSource(shader, source)
			gl.compileShader(shader)
			gl.attachShader(program, shader)
		}
	}
	gl.bindAttribLocation(program, 0, "a")
	gl.linkProgram(program)
	gl.useProgram(program)
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
	gl.enableVertexAttribArray(0)
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
	const resolution = gl.getUniformLocation(program, "R")
	const time = gl.getUniformLocation(program, "T")
	gl.viewport(0, 0, canvas.width, canvas.height)
	const paint = (t: number) => {
		gl.uniform2f(resolution, canvas.width, canvas.height)
		gl.uniform1f(time, t)
		gl.drawArrays(gl.TRIANGLES, 0, 3)
	}
	paint(3)
	let frame = 0
	let observer: IntersectionObserver | undefined
	if (!still) {
		let t = 3
		let last = 0
		let spent = 0
		// The browser holds animation frames back while the page is hidden.
		const tick = (now: number) => {
			const dt = last ? Math.min(0.05, (now - last) / 1000) : 0
			last = now
			spent += dt
			const speed = once ? Math.max(0, Math.min(1, (5.2 - spent) / 1.6)) : 1
			t += dt * speed
			paint(t)
			if (speed > 0) {
				frame = requestAnimationFrame(tick)
			}
		}
		observer = new IntersectionObserver((entries) => {
			cancelAnimationFrame(frame)
			last = 0
			if (entries.at(-1)?.isIntersecting === true) {
				frame = requestAnimationFrame(tick)
			}
		})
		observer.observe(canvas)
	}
	return () => {
		cancelAnimationFrame(frame)
		observer?.disconnect()
		gl.getExtension("WEBGL_lose_context")?.loseContext()
	}
}
