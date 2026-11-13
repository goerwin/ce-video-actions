(() => {
	// YouTube pages: player viewport mode, theater shortcut, and Shorts playback shortcut.
	if (
		window._ceVideoActionsDidRun ||
		window.location.hostname !== "www.youtube.com"
	) return;
	window._ceVideoActionsDidRun = true;

	let maximizeBtn = null;
	let scrollPosition;

	const style = document.createElement("style");
	style.textContent = `
    html {
      overflow: hidden;
    }

    #items,
    #comments,
    #related,
    .ytp-overlays-container,
    #below,
    #secondary {
      /* Keep text measurable for YouTube's description resize observer. */
      opacity: 0 !important;
      pointer-events: none !important;
    }

    #player,
    #player-theater-container,
    #player-container-inner,
    #page-manager {
      z-index: 10000000 !important;
      position: fixed !important;
      inset: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      min-height: auto !important;
      max-height: none !important;
      height: 100% !important;
      width: 100% !important;
    }

    .ytp-chrome-bottom {
      left: 12px !important;
      width: auto !important;
      right: 12px !important;
      position: fixed !important;
      bottom: 0 !important;
      margin: 0 !important;
    }

    .html5-video-player {
      z-index: 10000;
    }

    video.video-stream.html5-main-video {
      background-color: black !important;
      position: fixed !important;
      top: 0 !important;
      left: 0 !important;
      width: 100% !important;
      height: 100% !important;
      max-height: none !important;
      z-index: 10000 !important;
      object-fit: contain !important;
    }
  `;

	function toggleMaximized() {
		if (!maximizeBtn) return;

		if (style.isConnected) {
			style.remove();
			window.dispatchEvent(new Event("resize"));
			// Restore now for rapid toggles, then after the player's resize callbacks.
			const position = scrollPosition;
			window.scrollTo(position);
			requestAnimationFrame(() => {
				if (!style.isConnected) window.scrollTo(position);
			});
			return;
		}

		scrollPosition = {
			left: window.scrollX,
			top: window.scrollY,
			behavior: "instant",
		};
		document.head.append(style);

		// Only the small player needs a resize to update the progress bar on entry.
		if (!document.querySelector("ytd-watch-flexy[theater]")) {
			window.dispatchEvent(new Event("resize"));
		}
	}

	function attachButton() {
		if (maximizeBtn) return;
		const original = document.querySelector(
			'.ytp-fullscreen-button.ytp-button, button[aria-label*="Full screen" i]',
		);
		if (!original) return;

		maximizeBtn = original.cloneNode(true);
		original.parentNode?.insertBefore(maximizeBtn, original.nextSibling);
		maximizeBtn.addEventListener("click", toggleMaximized);
		// Stop watching once attached, so removed controls cannot trigger a reinsertion loop.
		observer.disconnect();
	}

	const observer = new MutationObserver(attachButton);
	observer.observe(document.body, { childList: true, subtree: true });
	attachButton();

	let shortsSpacePressed = false;
	function handleShortsSpace(evt) {
		if (evt.code !== "Space" && evt.key !== " ") return;
		if (evt.type === "keyup") {
			if (!shortsSpacePressed) return;
			shortsSpacePressed = false;
		} else {
			if (
				!location.pathname.startsWith("/shorts/") || evt.defaultPrevented ||
				evt.altKey || evt.ctrlKey || evt.metaKey || evt.shiftKey || evt.isComposing ||
				evt.composedPath().some((element) => element instanceof HTMLElement && (
					element.isContentEditable || element.matches(
						'input, textarea, select, button, a[href], [role="button"], [role="textbox"], [role="slider"], [role="checkbox"], [role="combobox"], [role="menu"], [role="dialog"], dialog[open]',
					)
				))
			) return;

			// Shorts preloads other players. Target the largest visible video, even when paused.
			let video;
			let largestArea = 0;
			for (const candidate of document.querySelectorAll("ytd-shorts video")) {
				if (!candidate.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
				const rect = candidate.getBoundingClientRect();
				const area = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0)) *
					Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
				if (area > largestArea) { video = candidate; largestArea = area; }
			}
			if (!video) return;
			shortsSpacePressed = true;
			if (!evt.repeat) {
				if (video.paused) video.play().catch(() => {});
				else video.pause();
			}
		}
		// Own both halves of this shortcut so YouTube cannot toggle it a second time.
		evt.preventDefault();
		evt.stopImmediatePropagation();
	}
	window.addEventListener("keydown", handleShortsSpace, true);
	window.addEventListener("keyup", handleShortsSpace, true);
	window.addEventListener("blur", () => { shortsSpacePressed = false; });

	document.addEventListener("keydown", (evt) => {
		if (!(evt.key === "Escape" || (evt.altKey && evt.key === "t"))) return;
		if (document.fullscreenElement) return;
		evt.preventDefault();
		evt.stopPropagation();
		attachButton();
		if (evt.shiftKey) {
			document.querySelector(".ytp-size-button")?.click();
		} else {
			toggleMaximized();
		}
	});
})();
