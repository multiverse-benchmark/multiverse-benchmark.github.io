import { useRef } from 'react';
import { Play, X } from 'lucide-react';
import './showcase-video.css';

/** The one-minute video of the title block: a task of the benchmark from the request to the verifiers. */
const VIDEO_URL = `${import.meta.env.BASE_URL}media/multiverse-showcase.mp4`;
export const SHOWCASE_VIDEO_LABEL = 'Watch 1-min showcase';

/**
 * A button of the title block that plays the video over the page. The file is
 * requested when the button is first pressed, so a visit that does not watch it
 * does not download it. Closing the player stops the video; pressing the
 * button again plays it from the start.
 */
export function ShowcaseVideo() {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  const open = () => {
    const player = video.current;
    if (!dialog.current || !player) return;
    dialog.current.showModal();
    if (!player.getAttribute('src')) player.setAttribute('src', VIDEO_URL);
    player.currentTime = 0;
    // The press of the button is what lets the browser play the sound.
    player.play().catch(() => { /* The controls of the player start it instead. */ });
  };
  const stop = () => video.current?.pause();

  return <>
    <button type="button" className="primary-button mv-focusable paper-button paper-button--video" onClick={open} data-showcase-video-open>
      <span className="paper-link-label"><Play size={15} fill="currentColor" /> {SHOWCASE_VIDEO_LABEL}</span>
    </button>
    {/* A click on the dimmed page around the player closes it, as the Escape key and the button do. */}
    <dialog
      ref={dialog}
      className="showcase-video"
      aria-label="MultiVerse in one minute"
      onClose={stop}
      onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}
    >
      <button type="button" className="showcase-video-close mv-focusable" onClick={() => dialog.current?.close()} aria-label="Close the video">
        <X size={18} />
      </button>
      <video ref={video} controls playsInline preload="none" data-showcase-video />
    </dialog>
  </>;
}
