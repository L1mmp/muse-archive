"""Local ComfyUI adapter for 24 fps MiniMax H3 and 30 fps delivery."""
from fractions import Fraction
from math import ceil, gcd

import torch
from comfy import model_management as mm, utils
from comfy.ldm.common_dit import pad_to_patch_size
from comfy_api.latest import InputImpl, Types

NATIVE = 24
OUTPUT = 30


def video_from(images, fps, audio=None):
    return InputImpl.VideoFromComponents(
        Types.VideoComponents(images=images, frame_rate=Fraction(fps), audio=audio)
    )


class MuseH3Prepare:
    CATEGORY = "Muse/H3"
    FUNCTION = "prepare"
    RETURN_TYPES = ("VIDEO", "INT", "MUSE_H3_TIMING")
    RETURN_NAMES = ("pose_video", "length", "timing_audio")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"video": ("VIDEO",)}}

    def prepare(self, video):
        data = video.get_components()
        frames, rate = data.images, float(data.frame_rate)
        if not len(frames) or rate <= 0:
            raise ValueError("Empty clip or invalid frame rate")
        count = round(len(frames) * OUTPUT / rate)
        if not 1 <= count <= 15 * OUTPUT:
            raise ValueError("Select up to 15 seconds with Trim Video")
        # H3 accepts 17k+5 frames. Hold the final pose during padding only.
        length = max(124, 5 + 17 * ceil((count * NATIVE / OUTPUT - 5) / 17))
        idx = torch.arange(length, device=frames.device, dtype=torch.float64)
        idx = (idx * rate / NATIVE).round().long().clamp_max(len(frames) - 1)
        pose = video_from(frames.index_select(0, idx), NATIVE)
        height, width = frames.shape[1:3]
        return pose, length, (count, data.audio, width, height)


def canvas(width, height):
    """Keep the exact reduced ratio, even MP4 sides and a bounded H3 canvas."""
    unit = gcd(width, height)
    dx, dy = 2 * width // unit, 2 * height // unit
    for k in range(1280 // max(dx, dy), 0, -1):
        w, h = dx * k, dy * k
        cw, ch = ceil(w / 32) * 32, ceil(h / 32) * 32
        if cw * ch <= 1024 * 1024:
            return w, h, cw, ch
    # Unusual ratios may require a larger output than the model can render.
    # Preserve that ratio in the MP4, only rounding the internal pose raster.
    if dx * dy > 4096 * 2160 or max(dx, dy) > 4096:
        raise ValueError("Exact even output for this aspect ratio exceeds 4K")
    scale = min(1280 / max(dx, dy), (960000 / (dx * dy)) ** 0.5)
    return dx, dy, ceil(dx * scale / 32) * 32, ceil(dy * scale / 32) * 32


class MuseH3Canvas:
    CATEGORY = "Muse/H3"
    FUNCTION = "fit"
    RETURN_TYPES = ("INT", "INT", "IMAGE", "MUSE_H3_LAYOUT")
    RETURN_NAMES = ("width", "height", "control_video", "layout_audio")

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"poses": ("IMAGE",), "timing_audio": ("MUSE_H3_TIMING",)}}

    def fit(self, poses, timing_audio):
        count, audio, width, height = timing_audio
        w, h, cw, ch = canvas(width, height)
        scale = min(1.0, cw / w, ch / h)
        iw, ih = max(1, round(w * scale)), max(1, round(h * scale))
        left, top = (cw - iw) // 2, (ch - ih) // 2
        # Fun ControlNet center-crops if given an unmatched aspect ratio.
        # Supply its exact canvas, with neutral margins around the whole pose.
        result = poses.new_zeros((len(poses), ch, cw, 3))
        for i in range(0, len(poses), 8):
            mm.throw_exception_if_processing_interrupted()
            batch = poses[i:i+8, :, :, :3].movedim(-1, 1)
            scaled = utils.common_upscale(batch, iw, ih, "bilinear", "disabled")
            result[i:i+8, top:top+ih, left:left+iw] = scaled.movedim(1, -1)
        return cw, ch, result, (count, audio, w, h, left, top, iw, ih, cw, ch)


class MuseH3Finish:
    CATEGORY = "Muse/H3"
    FUNCTION = "finish"
    RETURN_TYPES = ("VIDEO",)
    RETURN_NAMES = ("mp4_30fps",)

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "images": ("IMAGE",),
            "interp_model": ("INTERP_MODEL",),
            "layout_audio": ("MUSE_H3_LAYOUT",),
        }}

    @torch.inference_mode()
    def finish(self, images, interp_model, layout_audio):
        count, audio, width, height, left_pad, top, iw, ih, cw, ch = layout_audio
        if tuple(images.shape[1:3]) != (ch, cw):
            raise ValueError("H3 canvas mismatch. Connect both dimensions from MuseH3Canvas.")
        if len(images) < ceil(count * NATIVE / OUTPUT):
            raise ValueError("H3 returned too few frames for the selected duration")
        net = interp_model.model
        device, dtype = interp_model.load_device, interp_model.model_dtype()
        mm.load_models_gpu([interp_model], memory_required=net.memory_used_forward(images.shape, dtype))
        align = getattr(net, "pad_align", 1)
        h, w = images.shape[1:3]

        def frame(i):
            x = images[i:i+1].movedim(-1, 1).to(device=device, dtype=dtype)
            return pad_to_patch_size(x, (align, align), padding_mode="reflect")

        result = torch.empty((count, height, width, 3), device="cpu", dtype=torch.float32)
        progress = utils.ProgressBar(count)
        # Sample only the needed timestamps, avoiding a 120 fps intermediate.
        for i in range(count):
            mm.throw_exception_if_processing_interrupted()
            left, remainder = divmod(i * NATIVE, OUTPUT)
            x = frame(left)
            if remainder and left + 1 < len(images):
                x = net(x, frame(left + 1), timestep=remainder / OUTPUT)
            x = x[:, :, top:top+ih, left_pad:left_pad+iw].float()
            if (iw, ih) != (width, height):
                x = utils.common_upscale(x, width, height, "bicubic", "disabled")
            result[i].copy_(x[0].movedim(0, -1).clamp_(0, 1))
            progress.update(1)
        if audio is not None:
            samples = round(count * audio["sample_rate"] / OUTPUT)
            audio = {**audio, "waveform": audio["waveform"][..., :samples]}
        return (video_from(result, OUTPUT, audio),)


NODE_CLASS_MAPPINGS = {"MuseH3Prepare": MuseH3Prepare, "MuseH3Finish": MuseH3Finish,
                       "MuseH3Canvas": MuseH3Canvas}
NODE_DISPLAY_NAME_MAPPINGS = {
    "MuseH3Prepare": "Muse · H3 Pose Timing",
    "MuseH3Canvas": "Muse · Match Video Aspect Ratio",
    "MuseH3Finish": "Muse · RIFE 30 fps + Source Audio",
}
