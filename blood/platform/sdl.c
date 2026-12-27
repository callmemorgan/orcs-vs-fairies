// Thin SDL 3 platform layer. Blood owns the game, UI and display list.
// Paths in draw records are relative to public/, just as they are on the web.
#include <SDL3/SDL.h>
#include <SDL3_ttf/SDL_ttf.h>
#include <avif/avif.h>
#include <webp/decode.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

static SDL_Window *window;
static SDL_AudioStream *stream;
static SDL_Gamepad *gamepad;
static SDL_Renderer *renderer;
static SDL_Surface *surface;
static SDL_Texture *maps[3];
static TTF_Font *fonts[4][160];
static int output_w, output_h;
static Uint64 last_time;

typedef struct { SDL_Texture *handle; char path[256]; } Image;
typedef struct { SDL_Texture *handle; char *label; int face, size; } Label;
static Image images[512];
static size_t image_count;
static Label labels[1024];

static SDL_Texture *decode(const char *path) {
    SDL_Surface *s = NULL;
    if (SDL_strcasestr(path, ".avif")) {
        avifDecoder *decoder = avifDecoderCreate();
        avifImage *image = avifImageCreateEmpty();
        if (decoder && image) {
            decoder->maxThreads = 4;
            if (avifDecoderReadFile(decoder, image, path) == AVIF_RESULT_OK) {
                s = SDL_CreateSurface((int)image->width, (int)image->height, SDL_PIXELFORMAT_RGBA32);
                if (s) {
                    avifRGBImage rgb;
                    avifRGBImageSetDefaults(&rgb, image);
                    rgb.format = AVIF_RGB_FORMAT_RGBA;
                    rgb.depth = 8;
                    rgb.pixels = s->pixels;
                    rgb.rowBytes = (uint32_t)s->pitch;
                    if (avifImageYUVToRGB(image, &rgb) != AVIF_RESULT_OK) {
                        SDL_DestroySurface(s);
                        s = NULL;
                    }
                }
            }
        }
        if (image) avifImageDestroy(image);
        if (decoder) avifDecoderDestroy(decoder);
    } else {
        int w, h;
        size_t len;
        uint8_t *data = SDL_LoadFile(path, &len);
        if (data && WebPGetInfo(data, len, &w, &h)) {
            s = SDL_CreateSurface(w, h, SDL_PIXELFORMAT_RGBA32);
            if (s && !WebPDecodeRGBAInto(data, len, s->pixels, (size_t)s->pitch * h, s->pitch)) {
                SDL_DestroySurface(s);
                s = NULL;
            }
        }
        SDL_free(data);
    }
    if (!s) return NULL;
    SDL_Texture *texture = SDL_CreateTextureFromSurface(renderer, s);
    SDL_DestroySurface(s);
    if (texture) {
        SDL_SetTextureBlendMode(texture, SDL_BLENDMODE_BLEND);
        SDL_SetTextureScaleMode(texture, SDL_SCALEMODE_LINEAR);
    }
    return texture;
}

static SDL_Texture *get_image(const char *path, size_t n) {
    if (n < 9 || n >= sizeof(images[0].path) || memcmp(path, "/assets/", 8)) return NULL;
    for (size_t i = 0; i < image_count; i++) {
        if (!strncmp(images[i].path, path, n) && !images[i].path[n]) return images[i].handle;
    }
    if (image_count >= SDL_arraysize(images)) return NULL;
    Image *image = &images[image_count++];
    memcpy(image->path, path, n);
    image->path[n] = 0;
    if (strstr(image->path, "..")) return NULL;
    char file[272];
    SDL_snprintf(file, sizeof(file), "public%s", image->path);
    image->handle = decode(file);
    if (!image->handle) SDL_Log("Could not decode %s", file);
    return image->handle;
}

static TTF_Font *load_font(int face, int size) {
    TTF_Font **font = &fonts[face][size];
    if (*font) return *font;
    static const char *const dirs[] = {
        "/usr/share/fonts/liberation", "/usr/share/fonts/truetype/liberation2",
        "/usr/share/fonts/truetype/liberation", "/usr/share/fonts/TTF",
        "/usr/share/fonts/truetype/dejavu", "/usr/local/share/fonts",
    };
    const char *family = face >= 2 ? "Serif" : "Sans";
    const char *style = (face & 1) ? "-Bold" : "-Regular";
    char path[512];
    for (size_t i = 0; i < SDL_arraysize(dirs); i++) {
        SDL_snprintf(path, sizeof(path), "%s/Liberation%s%s.ttf", dirs[i], family, style);
        *font = TTF_OpenFont(path, (float)size);
        if (*font) return *font;
        SDL_snprintf(path, sizeof(path), "%s/DejaVu%s%s.ttf", dirs[i], family, (face & 1) ? "-Bold" : "");
        *font = TTF_OpenFont(path, (float)size);
        if (*font) return *font;
    }
    return NULL;
}

static SDL_Texture *label_texture(const char *text, size_t n, int face, int size) {
    uint32_t hash = (uint32_t)(size * 4 + face);
    for (size_t i = 0; i < n; i++) hash = 16777619u * (hash ^ (uint8_t)text[i]);
    Label *label = &labels[hash % SDL_arraysize(labels)];
    if (label->handle && label->face == face && label->size == size &&
        SDL_strlen(label->label) == n && !memcmp(text, label->label, n)) return label->handle;
    TTF_Font *font = load_font(face, size);
    if (!font) return NULL;
    SDL_Surface *s = TTF_RenderText_Blended(font, text, n, (SDL_Color){255,255,255,255});
    if (!s) return NULL;
    if (label->handle) SDL_DestroyTexture(label->handle);
    SDL_free(label->label);
    label->face = face;
    label->size = size;
    label->label = SDL_strndup(text, n);
    label->handle = SDL_CreateTextureFromSurface(renderer, s);
    SDL_DestroySurface(s);
    return label->handle;
}

static SDL_FColor rgb(unsigned value, float alpha) {
    return (SDL_FColor){ (value >> 16 & 255)/255.f, (value >> 8 & 255)/255.f, (value & 255)/255.f, alpha };
}
static void quad(SDL_FPoint a, SDL_FPoint b, SDL_FPoint c, SDL_FPoint d, SDL_FColor top, SDL_FColor bottom) {
    SDL_Vertex v[] = {{a,top,{0,0}}, {b,top,{0,0}}, {c,bottom,{0,0}}, {d,bottom,{0,0}}};
    static const int idx[] = {0,1,2, 0,2,3};
    SDL_RenderGeometry(renderer, NULL, v, 4, idx, 6);
}

static void bitmap(int index, int w, int h, const uint8_t *data, const SDL_FRect *r) {
    SDL_Texture *texture = maps[index];
    if (texture && (texture->w != w || texture->h != h)) {
        SDL_DestroyTexture(texture);
        texture = NULL;
    }
    if (!texture) {
        texture = maps[index] = SDL_CreateTexture(renderer, SDL_PIXELFORMAT_RGBA32, SDL_TEXTUREACCESS_STREAMING, w, h);
        if (!texture) return;
        SDL_SetTextureScaleMode(texture, index ? SDL_SCALEMODE_LINEAR : SDL_SCALEMODE_NEAREST);
        SDL_SetTextureBlendMode(texture, SDL_BLENDMODE_BLEND);
    }
    if (data) SDL_UpdateTexture(texture, NULL, data, w * 4);
    SDL_RenderTexture(renderer, texture, NULL, r);
}

void ovf_draw(const float *words, size_t length, const uint8_t *bytes, size_t size, float scale) {
    SDL_SetRenderScale(renderer, scale, scale);
    SDL_SetRenderClipRect(renderer, NULL);
    SDL_SetRenderDrawColor(renderer, 10, 19, 20, 255);
    SDL_RenderClear(renderer);
    for (size_t i = 0; i + 12 <= length; i += 12) {
        const float *p = words + i;
        float x = p[1], y = p[2], w = p[3], h = p[4];
        int op = (int)p[0];
        unsigned value = (unsigned)p[5];
        float alpha = p[6], option = p[7];
        SDL_FColor c = rgb(value, alpha);
        SDL_FRect r = {x, y, w, h};
        if (op <= 4) SDL_SetRenderDrawColorFloat(renderer, c.r, c.g, c.b, c.a);
        switch (op) {
        case 0: SDL_RenderFillRect(renderer, &r); break;
        case 1: SDL_RenderRect(renderer, &r); break;
        case 2: SDL_RenderLine(renderer, x, y, w, h); break;
        case 3: {
            SDL_FPoint v[] = {{x, y-h/2}, {x+w/2, y}, {x, y+h/2}, {x-w/2, y}, {x, y-h/2}};
            if (option) SDL_RenderLines(renderer, v, 5);
            else quad(v[0], v[1], v[2], v[3], c, c);
            break;
        }
        case 4: {
            enum { segments = 32 };
            SDL_FPoint ring[segments + 1];
            for (int k = 0; k <= segments; k++) {
                float angle = (float)(2 * SDL_PI_F * k / segments);
                ring[k] = (SDL_FPoint){x + w * 0.5f * cosf(angle), y + h * 0.5f * sinf(angle)};
            }
            if (option) SDL_RenderLines(renderer, ring, segments + 1);
            else {
                SDL_Vertex verts[segments+1];
                int indices[3*segments];
                verts[0] = (SDL_Vertex){{x, y}, c, {0,0}};
                for (int j = 0; j < segments; j++) {
                    verts[j+1] = (SDL_Vertex){ ring[j], c, {0,0} };
                    indices[j*3] = 0;
                    indices[j*3+1] = j+1;
                    indices[j*3+2] = (j+1) % segments + 1;
                }
                SDL_RenderGeometry(renderer, NULL, verts, segments+1, indices, 3*segments);
            }
            break;
        }
        case 5: {
            size_t off = (size_t)p[8], n = (size_t)p[9];
            if (!n || off + n > size) break;
            int face = (int)option & 3, align = (int)option / 4;
            int font_size = SDL_clamp((int)roundf(h * scale), 6, 159);
            SDL_Texture *text = label_texture((const char *)bytes + off, n, face, font_size);
            if (!text) break;
            r.w = text->w / scale;
            r.h = text->h / scale;
            if (w > 0 && r.w > w) r.w = w;
            r.x = roundf((x - r.w * align / 2) * scale) / scale;
            r.y = roundf((y - r.h / 2) * scale) / scale;
            SDL_SetTextureColorModFloat(text, c.r, c.g, c.b);
            SDL_RenderTexture(renderer, text, NULL, &r);
            break;
        }
        case 6: {
            size_t n = (size_t)option;
            if (value + n > size) break;
            SDL_Texture *tex = get_image((const char *)bytes + value, n);
            if (!tex) break;
            SDL_FRect src = {p[8], p[9], p[10], p[11]};
            if (src.w == 0 && tex->w && tex->h) {
                float ratio = fminf(r.w / tex->w, r.h / tex->h);
                float iw = ratio * tex->w, ih = ratio * tex->h;
                r.x += (r.w - iw) / 2;
                r.y += (r.h - ih) / 2;
                r.w = iw;
                r.h = ih;
            }
            SDL_SetTextureAlphaModFloat(tex, alpha);
            SDL_RenderTexture(renderer, tex, src.w > 0 ? &src : NULL, &r);
            break;
        }
        case 7:
            quad((SDL_FPoint){x,y}, (SDL_FPoint){x+w,y}, (SDL_FPoint){x+w,y+h},
                 (SDL_FPoint){x,y+h}, c, rgb((unsigned)option, alpha));
            break;
        case 8: {
            SDL_Rect clip = {(int)x, (int)y, (int)w, (int)h};
            SDL_SetRenderClipRect(renderer, w > 0 ? &clip : NULL);
            break;
        }
        case 10:
            if (!option || value + (size_t)p[10] * (size_t)p[11] * 4 <= size)
                bitmap(2, (int)p[10], (int)p[11], option ? bytes + value : NULL, &r);
            break;
        case 9:
            if (value + (size_t)p[10] * (size_t)p[11] * 4 <= size)
                bitmap(option != 0, (int)p[10], (int)p[11], bytes + value, &r);
            break;
        }
    }
    if (surface) SDL_RenderPresent(renderer);
}

int ovf_open(int width, int height, int offscreen) {
    if (!offscreen && !SDL_Init(SDL_INIT_VIDEO)) goto fail;
    if (!TTF_Init()) goto fail;
    if (offscreen) {
        surface = SDL_CreateSurface(width, height, SDL_PIXELFORMAT_RGBA32);
        if (surface) renderer = SDL_CreateSoftwareRenderer(surface);
    } else {
        window = SDL_CreateWindow("Orcs vs Fairies", width, height, SDL_WINDOW_RESIZABLE | SDL_WINDOW_HIGH_PIXEL_DENSITY);
        if (window) {
            SDL_SetWindowMinimumSize(window, 800, 480);
            renderer = SDL_CreateRenderer(window, NULL);
            if (renderer && !SDL_SetRenderVSync(renderer, 1)) SDL_ClearError();
        }
    }
    if (!renderer || !load_font(0, 16) || !load_font(2, 30)) goto fail;
    SDL_SetRenderDrawBlendMode(renderer, SDL_BLENDMODE_BLEND);
    SDL_GetCurrentRenderOutputSize(renderer, &output_w, &output_h);
    if (!offscreen && SDL_InitSubSystem(SDL_INIT_AUDIO)) {
        const SDL_AudioSpec spec = {SDL_AUDIO_F32, 1, 24000};
        stream = SDL_OpenAudioDeviceStream(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, &spec, NULL, NULL);
        if (stream) SDL_ResumeAudioStreamDevice(stream);
    }
    if (!offscreen && SDL_InitSubSystem(SDL_INIT_GAMEPAD)) {
        int count = 0;
        SDL_JoystickID *devices = SDL_GetGamepads(&count);
        if (count > 0) gamepad = SDL_OpenGamepad(devices[0]);
        SDL_free(devices);
    }
    last_time = SDL_GetTicksNS();
    return 1;
fail:
    SDL_Log("Could not open renderer or fonts: %s", SDL_GetError());
    return 0;
}

int ovf_snapshot(const uint8_t *file, size_t n) {
    char *path = SDL_strndup((const char *)file, n);
    SDL_Surface *pixels = surface ? surface : SDL_RenderReadPixels(renderer, NULL);
    int ok = pixels && path && SDL_SavePNG(pixels, path);
    if (pixels && pixels != surface) SDL_DestroySurface(pixels);
    SDL_free(path);
    return ok;
}

int ovf_audio_room(void) {
    return stream && SDL_GetAudioStreamQueued(stream) < 2048 * (int)sizeof(float);
}

void ovf_desktop_audio(const float *samples, size_t n) {
    if (stream) SDL_PutAudioStreamData(stream, samples, (int)(n * sizeof(float)));
}

int ovf_desktop_pad(float *axes, size_t count) {
    if (count < 5 || !gamepad || !SDL_GamepadConnected(gamepad)) return -1;
    static const SDL_GamepadButton buttons[] = {
        SDL_GAMEPAD_BUTTON_SOUTH, SDL_GAMEPAD_BUTTON_EAST, SDL_GAMEPAD_BUTTON_WEST, SDL_GAMEPAD_BUTTON_NORTH,
        SDL_GAMEPAD_BUTTON_LEFT_SHOULDER, SDL_GAMEPAD_BUTTON_RIGHT_SHOULDER, SDL_GAMEPAD_BUTTON_BACK,
        SDL_GAMEPAD_BUTTON_START, SDL_GAMEPAD_BUTTON_DPAD_LEFT, SDL_GAMEPAD_BUTTON_DPAD_RIGHT,
        SDL_GAMEPAD_BUTTON_DPAD_UP, SDL_GAMEPAD_BUTTON_DPAD_DOWN
    };
    int mask = 0;
    for (unsigned i = 0; i < SDL_arraysize(buttons); ++i)
        if (SDL_GetGamepadButton(gamepad, buttons[i])) mask |= 1 << i;
    axes[0] = SDL_GetGamepadAxis(gamepad, SDL_GAMEPAD_AXIS_LEFTX) / 32768.0f;
    axes[1] = SDL_GetGamepadAxis(gamepad, SDL_GAMEPAD_AXIS_LEFTY) / 32768.0f;
    axes[2] = SDL_GetGamepadAxis(gamepad, SDL_GAMEPAD_AXIS_RIGHTX) / 32768.0f;
    axes[3] = SDL_GetGamepadAxis(gamepad, SDL_GAMEPAD_AXIS_RIGHTY) / 32768.0f;
    axes[4] = (SDL_GetGamepadAxis(gamepad, SDL_GAMEPAD_AXIS_RIGHT_TRIGGER)
             - SDL_GetGamepadAxis(gamepad, SDL_GAMEPAD_AXIS_LEFT_TRIGGER)) / 32768.0f;
    return mask;
}

void ovf_close(void) {
    if (gamepad) SDL_CloseGamepad(gamepad);
    gamepad = NULL;
    if (stream) SDL_DestroyAudioStream(stream);
    for (size_t i = 0; i < image_count; i++) if (images[i].handle) SDL_DestroyTexture(images[i].handle);
    for (size_t i = 0; i < SDL_arraysize(labels); i++) {
        if (labels[i].handle) SDL_DestroyTexture(labels[i].handle);
        SDL_free(labels[i].label);
    }
    for (size_t i = 0; i < SDL_arraysize(maps); i++) if (maps[i]) SDL_DestroyTexture(maps[i]);
    for (int face = 0; face < 4; face++) for (int i = 0; i < 160; i++)
        if (fonts[face][i]) TTF_CloseFont(fonts[face][i]);
    if (renderer) SDL_DestroyRenderer(renderer);
    if (surface) SDL_DestroySurface(surface);
    if (window) SDL_DestroyWindow(window);
    TTF_Quit();
    SDL_Quit();
}

static int key_number(SDL_Keycode key) {
    if (key >= SDLK_A && key <= SDLK_Z) return 'A' + (int)(key - SDLK_A);
    if (key >= SDLK_F1 && key <= SDLK_F12) return 201 + (int)(key - SDLK_F1);
    switch (key) {
        case SDLK_LEFT: return 128;
        case SDLK_RIGHT: return 129;
        case SDLK_UP: return 130;
        case SDLK_DOWN: return 131;
        case SDLK_PAGEUP: return 133;
        case SDLK_PAGEDOWN: return 134;
        default: return key < 128 ? (int)key : 0;
    }
}

int ovf_local_date(uint8_t *out, size_t size) {
    SDL_Time time;
    SDL_DateTime date;
    if (size < 11 || !SDL_GetCurrentTime(&time) || !SDL_TimeToDateTime(time, &date, true)) return 0;
    return SDL_snprintf((char *)out, size, "%04d-%02d-%02d", date.year, date.month, date.day) == 10;
}

uint32_t ovf_seed(void) { return (uint32_t)SDL_GetPerformanceCounter(); }

double ovf_clock(float *size, size_t count) {
    if (count < 2) return 0;
    SDL_GetCurrentRenderOutputSize(renderer, &output_w, &output_h);
    size[0] = (float)output_w;
    size[1] = (float)output_h;
    Uint64 now = SDL_GetTicksNS();
    double seconds = (double)(now - last_time) / 1000000000.0;
    last_time = now;
    return seconds;
}

// The platform file picker may call back on another thread. Transfer an
// owned path to the event loop and leave file parsing to Blood.
static char drop_path[4096];
static void SDLCALL selected(void *userdata, const char *const *files, int filter) {
    (void)userdata;
    (void)filter;
    if (files && !files[0]) return;
    SDL_Event event = {0};
    event.type = SDL_EVENT_USER;
    event.user.data1 = SDL_strdup(files ? files[0] : "");
    if (!SDL_PushEvent(&event)) SDL_free(event.user.data1);
}

void ovf_choose_file(void) {
    static const SDL_DialogFileFilter filters[] = { {"Blood maps and replays", "json"} };
    SDL_ShowOpenFileDialog(selected, NULL, window, filters, 1, NULL, false);
}

int ovf_drop_file(uint8_t *buf, size_t n) {
    size_t len = SDL_strlen(drop_path);
    if (len > n) return 0;
    memcpy(buf, drop_path, len);
    drop_path[0] = 0;
    return (int)len;
}

int ovf_event(float *out, size_t n) {
    if (n < 6) return -1;
    SDL_Event event;
    while (SDL_PollEvent(&event)) {
        int kind = 0, key = 0;
        float x = 0, y = 0, delta = 0;
        SDL_Keymod mods = SDL_GetModState();
        int flags = !!(mods & SDL_KMOD_SHIFT) + 2 * !!(mods & SDL_KMOD_CTRL);
        switch (event.type) {
            case SDL_EVENT_QUIT: case SDL_EVENT_WINDOW_CLOSE_REQUESTED: return -1;
            case SDL_EVENT_DROP_FILE:
            case SDL_EVENT_USER: {
                const char *path = event.type == SDL_EVENT_USER ? event.user.data1 : event.drop.data;
                if (!path || SDL_strlcpy(drop_path, path, sizeof(drop_path)) >= sizeof(drop_path))
                    drop_path[0] = 0;
                if (event.type == SDL_EVENT_USER) SDL_free(event.user.data1);
                return 2;
            }
            case SDL_EVENT_WINDOW_FOCUS_LOST: kind = 6; break;
            case SDL_EVENT_MOUSE_MOTION:
                x = event.motion.x; y = event.motion.y;
                break;
            case SDL_EVENT_MOUSE_BUTTON_DOWN: case SDL_EVENT_MOUSE_BUTTON_UP:
                kind = event.type == SDL_EVENT_MOUSE_BUTTON_DOWN ? 1 : 2;
                key = event.button.button;
                x = event.button.x; y = event.button.y;
                if (event.button.clicks > 1) flags |= 8;
                break;
            case SDL_EVENT_MOUSE_WHEEL:
                kind = 3; x = event.wheel.mouse_x; y = event.wheel.mouse_y;
                delta = event.wheel.y * (event.wheel.direction == SDL_MOUSEWHEEL_FLIPPED ? -0.13f : 0.13f);
                break;
            case SDL_EVENT_GAMEPAD_ADDED:
                if (!gamepad) gamepad = SDL_OpenGamepad(event.gdevice.which);
                continue;
            case SDL_EVENT_GAMEPAD_REMOVED:
                if (gamepad && SDL_GetGamepadID(gamepad) == event.gdevice.which) {
                    SDL_CloseGamepad(gamepad);
                    gamepad = NULL;
                }
                continue;
            case SDL_EVENT_KEY_DOWN: case SDL_EVENT_KEY_UP:
                if (event.key.repeat) continue;
                key = key_number(event.key.key);
                if (!key) continue;
                if (key == 211 && event.type == SDL_EVENT_KEY_DOWN) {
                    SDL_SetWindowFullscreen(window, !(SDL_GetWindowFlags(window) & SDL_WINDOW_FULLSCREEN));
                    continue;
                }
                kind = event.type == SDL_EVENT_KEY_DOWN ? 4 : 5;
                break;
            default: continue;
        }
        float ratio = SDL_GetWindowPixelDensity(window);
        out[0] = (float)kind;
        out[1] = x * ratio; out[2] = y * ratio;
        out[3] = (float)key; out[4] = (float)flags; out[5] = delta;
        return 1;
    }
    return 0;
}

void ovf_wait(void) {
    SDL_RenderPresent(renderer);
    Uint64 frame = SDL_GetTicksNS() - last_time;
    if (frame < 15000000u) SDL_DelayNS(15000000u - frame);
}

int ovf_pref_dir(uint8_t *buf, size_t n) {
    char *folder = SDL_GetPrefPath("Morgana", "Orcs vs Fairies");
    if (!folder) return 0;
    size_t length = SDL_strlen(folder);
    if (length <= n) memcpy(buf, folder, length);
    SDL_free(folder);
    return length <= n ? (int)length : 0;
}
