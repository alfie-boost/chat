// Live conversation with OpenAI's Realtime API over WebRTC.
// The browser exchanges SDP directly with the API using an ephemeral key,
// matching Hollama's browser-only architecture (user's own API key).

export type LiveVoiceStatus =
	'idle' | 'connecting' | 'listening' | 'assistant-speaking' | 'closed' | 'error';

export interface LiveVoiceHandlers {
	onStatus?: (status: LiveVoiceStatus, error?: string) => void;
	onUserTranscript?: (text: string) => void;
	onAssistantTranscript?: (text: string) => void;
}

interface RealtimeEvent {
	type: string;
	delta?: string;
	transcript?: string;
	error?: { message?: string };
}

export class LiveVoiceSession {
	private peerConnection: RTCPeerConnection | undefined;
	private dataChannel: RTCDataChannel | undefined;
	private mediaStream: MediaStream | undefined;

	constructor(private handlers: LiveVoiceHandlers = {}) {}

	setHandlers(handlers: LiveVoiceHandlers) {
		this.handlers = handlers;
	}

	get isActive(): boolean {
		return this.peerConnection !== undefined;
	}

	/**
	 * Starts a realtime session. Requires an OpenAI connection (the ephemeral
	 * token endpoint is specific to OpenAI's Realtime API).
	 */
	async connect(options: {
		baseUrl: string;
		apiKey: string;
		model: string;
		voice?: string;
		instructions?: string;
	}): Promise<void> {
		if (this.isActive) return;
		this.handlers.onStatus?.('connecting');

		try {
			const sessionResponse = await fetch(`${options.baseUrl}/realtime/sessions`, {
				method: 'POST',
				headers: { Authorization: `Bearer ${options.apiKey}`, 'Content-Type': 'application/json' },
				body: JSON.stringify({
					model: options.model,
					voice: options.voice,
					instructions: options.instructions
				})
			});

			if (!sessionResponse.ok) {
				throw new Error(`Failed to create realtime session: ${await sessionResponse.text()}`);
			}

			const session = await sessionResponse.json();
			const ephemeralKey: string = session.client_secret?.value;
			if (!ephemeralKey) throw new Error('Realtime session response is missing client_secret');

			const peerConnection = new RTCPeerConnection();
			this.peerConnection = peerConnection;

			const audio = new Audio();
			audio.autoplay = true;
			peerConnection.ontrack = (event) => {
				audio.srcObject = event.streams[0];
			};

			this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
			this.mediaStream
				.getAudioTracks()
				.forEach((track) => peerConnection.addTrack(track, this.mediaStream!));

			const dataChannel = peerConnection.createDataChannel('oai-events');
			this.dataChannel = dataChannel;
			dataChannel.onmessage = (event) => this.handleEvent(JSON.parse(event.data) as RealtimeEvent);

			const offer = await peerConnection.createOffer();
			await peerConnection.setLocalDescription(offer);

			const answerResponse = await fetch(`${options.baseUrl}/realtime?model=${options.model}`, {
				method: 'POST',
				body: offer.sdp,
				headers: {
					Authorization: `Bearer ${ephemeralKey}`,
					'Content-Type': 'application/sdp'
				}
			});

			if (!answerResponse.ok) {
				throw new Error(`Realtime negotiation failed: ${await answerResponse.text()}`);
			}

			await peerConnection.setRemoteDescription({
				type: 'answer',
				sdp: await answerResponse.text()
			});

			this.handlers.onStatus?.('listening');
		} catch (error) {
			this.disconnect();
			const message = error instanceof Error ? error.message : String(error);
			this.handlers.onStatus?.('error', message);
		}
	}

	disconnect(): void {
		this.dataChannel?.close();
		this.dataChannel = undefined;
		this.peerConnection?.close();
		this.peerConnection = undefined;
		this.mediaStream?.getTracks().forEach((track) => track.stop());
		this.mediaStream = undefined;
		this.handlers.onStatus?.('closed');
	}

	private handleEvent(event: RealtimeEvent): void {
		switch (event.type) {
			case 'conversation.item.input_audio_transcription.completed':
				if (event.transcript) this.handlers.onUserTranscript?.(event.transcript);
				break;
			case 'response.audio_transcript.delta':
				if (event.delta) this.handlers.onAssistantTranscript?.(event.delta);
				break;
			case 'response.created':
				this.handlers.onStatus?.('assistant-speaking');
				break;
			case 'response.done':
				this.handlers.onStatus?.('listening');
				break;
			case 'error':
				this.handlers.onStatus?.('error', event.error?.message ?? 'Unknown realtime error');
				break;
		}
	}
}
