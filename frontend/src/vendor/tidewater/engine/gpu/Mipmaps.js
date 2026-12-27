import { GPU } from './GPU.js';

// Box-filtered mip chain generation for 2d / 2d-array / cube textures with a filterable,
// renderable format (render pass per level and layer). Storage-written textures that need a
// custom downsample (e.g. the FFT maps) do their own.

const _pipelines = new Map();
const _warming = new Map();
let _module = null;

function descFor( format ) {

	if ( ! _module ) _module = GPU.device.createShaderModule( { label: 'mipmap', code: /* wgsl */`
		struct VSOut { @builtin( position ) pos: vec4f, @location( 0 ) uv: vec2f };
		@vertex fn vs( @builtin( vertex_index ) i: u32 ) -> VSOut {
			let p = vec2f( f32( ( i << 1u ) & 2u ), f32( i & 2u ) );
			var o: VSOut;
			o.pos = vec4f( p * 2.0 - 1.0, 0.0, 1.0 );
			o.uv = vec2f( p.x, 1.0 - p.y );
			return o;
		}
		@group( 0 ) @binding( 0 ) var src: texture_2d<f32>;
		@group( 0 ) @binding( 1 ) var smp: sampler;
		@fragment fn fs( in: VSOut ) -> @location( 0 ) vec4f {
			return textureSampleLevel( src, smp, in.uv, 0.0 );
		}
	` } );
	return {
		label: 'mipmap ' + format,
		layout: 'auto',
		vertex: { module: _module, entryPoint: 'vs' },
		fragment: { module: _module, entryPoint: 'fs', targets: [ { format } ] },
		primitive: { topology: 'triangle-list' },
	};

}

function pipelineFor( format ) {

	let p = _pipelines.get( format );
	if ( p ) return p;
	// (made on the spot only when not warmed ahead: a synchronous compile holds the browser's GPU
	// process — and the page's frames — some 20 ms)
	p = GPU.device.createRenderPipeline( descFor( format ) );
	_pipelines.set( format, p );
	return p;

}

// (local modification) the pipelines of the usual formats made ahead, asynchronously
export function warmMipmaps( formats ) {
  return Promise.all(formats.map(format => {
    if (_pipelines.has(format)) return;
    if (!_warming.has(format)) _warming.set(format, GPU.device.createRenderPipelineAsync(descFor(format)).then(p => {
      if (!_pipelines.has(format)) _pipelines.set(format, p);
    }).finally(() => _warming.delete(format)));
    return _warming.get(format);
  }));

}

// per texture: the views, bind groups and pass descriptors of each level/layer, rebuilt when the
// GPUTexture changes (textures regenerated every frame, e.g. the caustics, reuse them)
const _chains = new WeakMap();

function chainFor( texture, g, pipeline ) {

	let c = _chains.get( texture );
	if ( c && c.gpu === g && c.pipeline === pipeline ) return c;
	const levels = texture.mipLevelCount;
	const layers = texture.dimension === '3d' ? 1 : texture.depth;
	const steps = [];
	const layout = pipeline.getBindGroupLayout( 0 );
	for ( let layer = 0; layer < layers; layer ++ ) {

		for ( let m = 1; m < levels; m ++ ) {

			const src = g.createView( { format: texture.format, dimension: '2d', baseMipLevel: m - 1, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 } );
			const dst = g.createView( { format: texture.format, dimension: '2d', baseMipLevel: m, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 } );
			const bg = GPU.device.createBindGroup( { label: 'mipmap ' + texture.label, layout, entries: [ { binding: 0, resource: src }, { binding: 1, resource: GPU.samplers.linearClamp } ] } );
			steps.push( { bg, desc: { label: 'mipmap', colorAttachments: [ { view: dst, loadOp: 'clear', storeOp: 'store', clearValue: [ 0, 0, 0, 0 ] } ] } } );

		}

	}

	c = { gpu: g, pipeline, steps };
	_chains.set( texture, c );
	return c;

}

export function generateMipmaps( texture, encoder = GPU.getEncoder() ) {

	if ( texture.mipLevelCount < 2 ) return;
	const g = texture.getGPU();
	const pipeline = pipelineFor( texture.format );
	const { steps } = chainFor( texture, g, pipeline );
	for ( let i = 0; i < steps.length; i ++ ) {

		const pass = encoder.beginRenderPass( steps[ i ].desc );
		pass.setPipeline( pipeline );
		pass.setBindGroup( 0, steps[ i ].bg );
		pass.draw( 3 );
		pass.end();

	}

}
