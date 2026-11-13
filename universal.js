(() => {
	// Other sites and embedded players: per-video viewport controls and iframe expansion.
	// Top-level YouTube pages are handled exclusively by youtube.js.
	if (window === window.top && location.hostname === "www.youtube.com") return;
	if (window._ceUniversalVideoActionsDidRun) return;
	window._ceUniversalVideoActionsDidRun = true;

	const messageType = "ce-video-actions:viewport";
	const icons = {
		maximize: "M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5",
		restore: "M3 8h5V3m8 0v5h5M8 21v-5H3m13 5v-5h5",
	};
	const videos = new Map();
	const roots = new Set();
	const pendingNodes = new Set([document]);
	let active = null;
	let overlay;
	let controls;
	let restoreButton;
	let updateFrame = 0;

	function scheduleUpdate() {
		if (!updateFrame) updateFrame = requestAnimationFrame(update);
	}

	const resizeObserver = new ResizeObserver(scheduleUpdate);
	const mutationObserver = new MutationObserver((records) => {
		for (const record of records) {
			for (const node of record.addedNodes) {
				if (node instanceof Element && node !== overlay) pendingNodes.add(node);
			}
		}
		scheduleUpdate();
	});

	function makeButton(label, iconPath, onClick) {
		const button = document.createElement("button");
		button.type = "button";
		button.setAttribute("aria-label", label);
		button.title = label;
		const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		icon.setAttribute("viewBox", "0 0 24 24");
		icon.setAttribute("aria-hidden", "true");
		icon.setAttribute("focusable", "false");
		const path = document.createElementNS(icon.namespaceURI, "path");
		path.setAttribute("d", iconPath);
		icon.append(path);
		button.append(icon);
		button.addEventListener("click", (event) => {
			if (!event.isTrusted) return;
			event.preventDefault();
			event.stopPropagation();
			onClick();
		});
		controls.append(button);
		return button;
	}

	function ensureOverlay() {
		if (overlay) return;
		overlay = document.createElement("div");
		overlay.setAttribute("data-ce-video-actions", "");
		overlay.popover = "manual";
		controls = overlay.attachShadow({ mode: "open" });
		const style = document.createElement("style");
		style.textContent = `
			:host {
				position: fixed !important; inset: 0 !important;
				width: 100% !important; height: 100% !important;
				margin: 0 !important; padding: 0 !important; border: 0 !important;
				background: transparent !important; pointer-events: none !important;
				overflow: visible !important; color-scheme: dark;
			}
			button {
				all: initial; position: fixed; box-sizing: border-box;
				display: grid; place-items: center; width: 32px; height: 32px;
				border: 1px solid #ffffff80; border-radius: 6px;
				background: #181818cc; color: white;
				cursor: pointer; pointer-events: auto;
			}
			svg {
				width: 18px; height: 18px; fill: none; stroke: currentColor;
				stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;
				pointer-events: none;
			}
			button:hover { background: #333; }
			button:focus-visible { outline: 2px solid white; outline-offset: 3px; }
			button[hidden] { display: none; }
		`;
		controls.append(style);
		restoreButton = makeButton("Restore video", icons.restore, () => restore());
		restoreButton.style.cssText = "top: 12px; right: 12px";
		restoreButton.hidden = true;
		document.documentElement.append(overlay);
		overlay.showPopover();
	}

	function scan(node) {
		if (!node.isConnected || node === overlay || overlay?.contains(node)) return;
		if (node instanceof Document || node instanceof ShadowRoot) {
			if (!roots.has(node)) {
				roots.add(node);
				mutationObserver.observe(node, { childList: true, subtree: true });
			}
		}
		if (node instanceof HTMLVideoElement && !videos.has(node)) {
			ensureOverlay();
			const button = makeButton("Maximize video", icons.maximize, () => maximize(findPlayer(node), node));
			videos.set(node, button);
			resizeObserver.observe(node);
		}
		if (node.shadowRoot) scan(node.shadowRoot);
		for (const element of node.querySelectorAll("*")) {
			if (element instanceof HTMLVideoElement) scan(element);
			else if (element.shadowRoot) scan(element.shadowRoot);
		}
	}

	function scanPendingNodes() {
		for (const node of pendingNodes) scan(node);
		pendingNodes.clear();
	}

	function update() {
		updateFrame = 0;
		scanPendingNodes();
		for (const root of roots) {
			if (root instanceof ShadowRoot && !root.host.isConnected) roots.delete(root);
		}
		if (active && !active.element.isConnected) restore();
		for (const [video, button] of videos) {
			if (!video.isConnected) {
				resizeObserver.unobserve(video);
				button.remove();
				videos.delete(video);
				continue;
			}
			const rect = video.getBoundingClientRect();
			button.hidden = !!active || !!document.fullscreenElement ||
				rect.width < 80 || rect.height < 45 || rect.bottom <= 0 || rect.right <= 0 ||
				rect.top >= innerHeight || rect.left >= innerWidth ||
				getComputedStyle(video).visibility === "hidden";
			if (!button.hidden) {
				button.style.top = `${Math.max(8, rect.top + 8)}px`;
				button.style.right = `${Math.max(8, innerWidth - rect.right + 8)}px`;
			}
		}
		if (restoreButton) restoreButton.hidden = !active || !!document.fullscreenElement;
	}

	function isRelevantPlayer(element) {
		if (!element.isConnected || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
		const rect = element.getBoundingClientRect();
		return rect.width >= 80 && rect.height >= 45;
	}

	function findOnlyVideo(event) {
		// A frame cannot establish how many players exist across the whole page.
		if (window !== window.top || event.composedPath().some((element) =>
			element instanceof HTMLElement && (element.isContentEditable ||
				element.matches('input, textarea, select, [role="textbox"], [role="combobox"]'))
		)) return null;
		scanPendingNodes();
		for (const root of roots) {
			// Leave Escape to open site UI. Our own controls use a separate manual popover.
			for (const element of root.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"], :popover-open')) {
				if (element !== overlay && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
			}
			// An embedded player may be inaccessible; do not guess from this document alone.
			if (Array.from(root.querySelectorAll("iframe")).some(isRelevantPlayer)) return null;
		}
		let onlyVideo = null;
		for (const video of videos.keys()) {
			if (!isRelevantPlayer(video)) continue;
			if (onlyVideo) return null;
			onlyVideo = video;
		}
		return onlyVideo;
	}

	function findPlayer(video) {
		// Include nearby custom controls, but stop before unrelated page content or another video.
		const bounds = video.getBoundingClientRect();
		let player = video;
		for (let parent = video.parentElement; parent instanceof HTMLElement && parent !== document.body;
			parent = parent.parentElement) {
			const rect = parent.getBoundingClientRect();
			if (parent.hasAttribute("popover") || parent.querySelectorAll("video").length !== 1 ||
				rect.width > bounds.width * 1.25 + 32 || rect.height > bounds.height * 1.25 + 64 ||
				rect.width < bounds.width - 2 || rect.height < bounds.height - 2) break;
			player = parent;
		}
		return player;
	}

	function setStyles(element, properties) {
		const hadStyle = element.hasAttribute("style");
		// Expand shorthands before saving, so e.g. inset does not erase an original top offset.
		const changes = document.createElement("div").style;
		for (const [name, value] of Object.entries(properties)) changes.setProperty(name, value);
		const previous = Array.from(changes, (name) =>
			[name, element.style.getPropertyValue(name), element.style.getPropertyPriority(name)]);
		for (const [name, value] of Object.entries(properties)) element.style.setProperty(name, value, "important");
		active.undo.push(() => {
			for (const [name, value, priority] of previous) {
				if (value) element.style.setProperty(name, value, priority);
				else element.style.removeProperty(name);
			}
			if (!hadStyle && !element.style.length) element.removeAttribute("style");
		});
	}

	function notifyParent(action) {
		if (window !== window.top) window.parent.postMessage({ type: messageType, action }, "*");
	}

	function maximize(element, video = null) {
		if (active?.element === element) return;
		if (active) restore(false);
		ensureOverlay();
		active = {
			element, video, undo: [], focus: document.activeElement,
			scroll: { left: scrollX, top: scrollY, behavior: "instant" },
			popover: element.getAttribute("popover"),
		};
		const fillViewport = {
			position: "fixed", inset: "0", width: "100%", height: "100%",
			"min-width": "0", "min-height": "0", "max-width": "none", "max-height": "none",
			margin: "0", padding: "0", border: "0", "box-sizing": "border-box",
			transform: "none", "object-fit": "contain", background: "black",
		};
		setStyles(element, fillViewport);
		setStyles(document.documentElement, { overflow: "hidden" });
		if (video && video !== element) {
			setStyles(video, fillViewport);
			for (let parent = video.parentElement; parent && parent !== element; parent = parent.parentElement) {
				setStyles(parent, { width: "100%", height: "100%", transform: "none", contain: "none" });
			}
		}
		if (video && !element.querySelector("button, [role=button], input")) {
			const hadControls = video.controls;
			video.controls = true;
			active.undo.push(() => { video.controls = hadControls; });
		}
		// The top layer escapes clipping and stacking contexts without moving or replacing the player.
		element.popover = "manual";
		element.showPopover();
		overlay.hidePopover();
		overlay.showPopover();
		restoreButton.focus({ preventScroll: true });
		notifyParent("maximize");
		update();
	}

	function restore(notify = true) {
		if (!active) return;
		const previous = active;
		active = null;
		if (previous.element instanceof HTMLIFrameElement) {
			previous.element.contentWindow?.postMessage({ type: messageType, action: "restore" }, "*");
		}
		previous.element.hidePopover();
		if (previous.popover === null) previous.element.removeAttribute("popover");
		else previous.element.setAttribute("popover", previous.popover);
		for (const undo of previous.undo.reverse()) undo();
		if (previous.focus?.isConnected) previous.focus.focus({ preventScroll: true });
		window.scrollTo(previous.scroll);
		requestAnimationFrame(() => { if (!active) window.scrollTo(previous.scroll); });
		if (notify) notifyParent("restore");
		scheduleUpdate();
	}

	window.addEventListener("message", (event) => {
		if (event.data?.type !== messageType) return;
		if (event.source === window.parent && window !== window.top) {
			if (event.data.action === "restore") restore(false);
			return;
		}
		const frame = Array.from(roots).flatMap((root) => Array.from(root.querySelectorAll("iframe")))
			.find((iframe) => iframe.contentWindow === event.source);
		if (!frame) return;
		// A child frame can expand only immediately after a real user interaction.
		if (event.data.action === "maximize" && navigator.userActivation.isActive) maximize(frame);
		else if (event.data.action === "restore" && active?.element === frame) restore();
	});
	window.addEventListener("keydown", (event) => {
		if (event.key !== "Escape" || !event.isTrusted || event.defaultPrevented || event.repeat ||
			event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing ||
			document.fullscreenElement) return;
		const video = active ? null : findOnlyVideo(event);
		if (!active && !video) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (active) restore();
		else maximize(findPlayer(video), video);
	}, true);
	window.addEventListener("scroll", scheduleUpdate, true);
	window.addEventListener("resize", scheduleUpdate);
	document.addEventListener("fullscreenchange", () => {
		if (!document.fullscreenElement && active && !active.element.matches(":popover-open")) {
			active.element.showPopover();
			overlay.hidePopover();
			overlay.showPopover();
		}
		scheduleUpdate();
	});
	// Discover open shadow roots attached after the initial scan when the user reaches a player.
	document.addEventListener("pointerover", (event) => {
		for (const node of event.composedPath()) {
			if (node instanceof Element && node !== overlay && node.shadowRoot && !roots.has(node.shadowRoot)) {
				pendingNodes.add(node.shadowRoot);
				scheduleUpdate();
			}
		}
	}, true);
	update();
})();
