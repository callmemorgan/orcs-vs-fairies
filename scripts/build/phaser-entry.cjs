/**
 * The parts of Phaser this game uses. The build and the dev server load this
 * instead of the full package; see phaser-slim.ts and "Phaser build" in
 * docs/ASSET_RUNTIME.md. Type declarations still describe all of Phaser, so
 * tests/phaser-slim.test.ts checks that source code stays within this list.
 */
const Extend = require('phaser/src/utils/object/Extend');

// Requiring a factory or creator registers its scene.add or scene.make method.
require('phaser/src/gameobjects/container/ContainerFactory');
require('phaser/src/gameobjects/graphics/GraphicsFactory');
require('phaser/src/gameobjects/graphics/GraphicsCreator');
require('phaser/src/gameobjects/image/ImageFactory');
require('phaser/src/gameobjects/image/ImageCreator');
require('phaser/src/gameobjects/rendertexture/RenderTextureFactory');
require('phaser/src/gameobjects/shader/ShaderFactory');
require('phaser/src/gameobjects/shader/ShaderCreator');
require('phaser/src/gameobjects/sprite/SpriteFactory');
require('phaser/src/gameobjects/text/TextFactory');
require('phaser/src/gameobjects/tilesprite/TileSpriteFactory');

// Requiring a file type registers its scene.load method.
require('phaser/src/loader/filetypes/AtlasJSONFile');
require('phaser/src/loader/filetypes/ImageFile');
require('phaser/src/loader/filetypes/JSONFile');
require('phaser/src/loader/filetypes/SpriteSheetFile');
require('phaser/src/loader/filetypes/SVGFile');

// The plugins that Phaser's plugins/DefaultPlugins.js gives every scene. It refuses to start without its core ones.
require('phaser/src/events/EventEmitter');
require('phaser/src/cameras/2d/CameraManager');
require('phaser/src/gameobjects/DisplayList');
require('phaser/src/gameobjects/UpdateList');
require('phaser/src/scene/ScenePlugin');
require('phaser/src/time/Clock');
require('phaser/src/data/DataManagerPlugin');
require('phaser/src/gameobjects/lights/LightsPlugin');
require('phaser/src/input/InputPlugin');
require('phaser/src/input/keyboard/KeyboardPlugin');
require('phaser/src/loader/LoaderPlugin');
require('phaser/src/tweens/TweenManager');

module.exports = Extend(false, {
  BlendModes: require('phaser/src/renderer/BlendModes'),
  Core: { Events: require('phaser/src/core/events') },
  Display: { Color: require('phaser/src/display/color') },
  Game: require('phaser/src/core/Game'),
  GameObjects: {
    Container: require('phaser/src/gameobjects/container/Container'),
    Graphics: require('phaser/src/gameobjects/graphics/Graphics'),
    Image: require('phaser/src/gameobjects/image/Image'),
    RenderTexture: require('phaser/src/gameobjects/rendertexture/RenderTexture'),
    Shader: require('phaser/src/gameobjects/shader/Shader'),
    Sprite: require('phaser/src/gameobjects/sprite/Sprite'),
    Text: require('phaser/src/gameobjects/text/Text'),
    TileSprite: require('phaser/src/gameobjects/tilesprite/TileSprite'),
  },
  Geom: { Rectangle: require('phaser/src/geom/rectangle') },
  Input: { Events: require('phaser/src/input/events'), Pointer: require('phaser/src/input/Pointer') },
  Loader: { Events: require('phaser/src/loader/events'), File: require('phaser/src/loader/File'), FILE_LOADING: require('phaser/src/loader/const').FILE_LOADING },
  Math: {
    Clamp: require('phaser/src/math/Clamp'),
    Vector2: require('phaser/src/math/Vector2'),
  },
  Renderer: require('phaser/src/renderer'),
  Scale: require('phaser/src/scale'),
  ScaleModes: require('phaser/src/renderer/ScaleModes'),
  Scene: require('phaser/src/scene/Scene'),
  Scenes: { Events: require('phaser/src/scene/events') },
  Textures: require('phaser/src/textures'),
  TintModes: require('phaser/src/renderer/TintModes'),
}, require('phaser/src/const'));
