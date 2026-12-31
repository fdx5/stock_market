import { ImageLoader, TextureLoader } from "three";
import { gitSources } from "../../gitAssets";

// TextureLoader returns a texture synchronously. Keep that same instance on
// failover so the material, colour space, repeat and anisotropy all survive.
export class GitTextureLoader extends TextureLoader {
  override load(...[url, onLoad, progress, onError]: Parameters<TextureLoader["load"]>) {
    const [first, backup] = gitSources(url);
    if (!backup) return super.load(first, onLoad, progress, onError);
    const texture = super.load(first, onLoad, progress, () => {
      const loader = new ImageLoader(this.manager).setCrossOrigin(this.crossOrigin);
      loader.load(backup, image => {
        texture.image = image;
        texture.needsUpdate = true;
        onLoad?.(texture);
      }, progress, onError);
    });
    return texture;
  }
}
