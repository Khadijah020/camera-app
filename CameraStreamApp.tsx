import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, Platform, Alert } from 'react-native';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import * as FileSystem from 'expo-file-system/legacy';
import axios from 'axios';
import { MaterialIcons } from '@expo/vector-icons';

// ⚠️ Update this with your actual backend/ngrok URL
const BACKEND_URL = 'https://67f22e2215ca.ngrok-free.app';
const CHUNK_DURATION = 45; // 30 seconds

export default function CameraStreamApp() {
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();
  const [isStreaming, setIsStreaming] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [status, setStatus] = useState('Stopped');
  const [videosSent, setVideosSent] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [cameraReady, setCameraReady] = useState(false);
  const [facing, setFacing] = useState<'front' | 'back'>('front');

  const cameraRef = useRef<CameraView>(null);
  const isStreamingRef = useRef(false);
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isProcessingRef = useRef(false);

  // Helper for debug logs
  const addLog = (message: string) => {
    const timestamp = new Date().toLocaleTimeString();
    const logMessage = `[${timestamp}] ${message}`;
    console.log(logMessage);
    setLogs(prev => [...prev.slice(-5), logMessage]); // Keep last 5 logs
  };

  // Ask for camera & mic permissions
  useEffect(() => {
    (async () => {
      if (!cameraPermission) await requestCameraPermission();
      if (!micPermission) await requestMicPermission();
    })();
  }, [cameraPermission, micPermission]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) {
        clearTimeout(recordingTimerRef.current);
      }
    };
  }, []);

  const startStreaming = () => {
    if (!cameraReady) {
      Alert.alert('Camera not ready', 'Please wait for the camera to initialize.');
      return;
    }
    addLog('🟢 START button pressed');
    setIsStreaming(true);
    isStreamingRef.current = true;
    setStatus('Starting...');
    setTimeout(() => recordChunk(), 500);
  };

  const stopStreaming = () => {
    addLog('🔴 STOP button pressed');
    isStreamingRef.current = false;
    setIsStreaming(false);
    setStatus('Stopped');
    setIsRecording(false);

    if (recordingTimerRef.current) {
      clearTimeout(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  };

  const recordChunk = async () => {
  if (!isStreamingRef.current || !cameraRef.current || isRecording || isProcessingRef.current) return;

  try {
    isProcessingRef.current = true;
    setIsRecording(true);
    setStatus('Recording...');
    addLog(`📹 Recording ${CHUNK_DURATION}s chunk`);

    const recordingPromise = cameraRef.current.recordAsync();
    
    await new Promise(resolve => setTimeout(resolve, CHUNK_DURATION * 1000));

    addLog(`⏱️ ${CHUNK_DURATION}s elapsed, stopping...`);
    await cameraRef.current.stopRecording();
    setIsRecording(false);
    
    const video = await recordingPromise;
    
    addLog(`✅ Recording returned: ${JSON.stringify(video)}`);
    
    if (!video?.uri) throw new Error('No URI returned');

    // Wait a bit for file to be written
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    const fileInfo = await FileSystem.getInfoAsync(video.uri);
    addLog(`📦 File exists: ${fileInfo.exists}`);
    
    if (fileInfo.exists) {
      const sizeBytes = (fileInfo as any).size ?? 0;
      addLog(`📦 Size: ${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`);
      
      if (sizeBytes === 0) {
        throw new Error('Video file is empty');
      }
    } else {
      throw new Error('Video file does not exist');
    }
    
    isProcessingRef.current = false;
    if (isStreamingRef.current) {
      addLog('⏭️ Next chunk...');
      setTimeout(recordChunk, 500);
    }
    
    uploadVideo(video.uri).catch(err => {
      addLog(`❌ Upload: ${err.message}`);
    });

  } catch (error: any) {
    isProcessingRef.current = false;
    setIsRecording(false);
    addLog(`❌ ${error.message}`);

    if (isStreamingRef.current) {
      setTimeout(recordChunk, 5000);
    }
  }
};

  const uploadVideo = async (uri: string) => {
  try {
    setStatus('Uploading...');
    addLog('📤 Uploading to backend...');

    const fileInfo = await FileSystem.getInfoAsync(uri);
    // fileInfo can be { exists: false, ... } or an object that includes size; guard/cast safely
    const sizeBytes = (fileInfo as any).size ?? 0;
    const sizeMB = (sizeBytes / (1024 * 1024)).toFixed(2);
    addLog(`📦 File size: ${sizeMB} MB`);

    const formData = new FormData();
    formData.append('video', {
      uri,
      type: 'video/mp4',
      name: `chunk_${Date.now()}.mp4`,
    } as any);

    console.log('Uploading to:', `${BACKEND_URL}/process_video`);
    const response = await axios.post(`${BACKEND_URL}/process_video`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 180000, // 3 minutes
      onUploadProgress: (progressEvent) => {
        const percentCompleted = Math.round((progressEvent.loaded * 100) / (progressEvent.total || 1));
        addLog(`📊 Upload: ${percentCompleted}%`);
      }
    });

    addLog('✅ Upload success!');
    // rest of code...
      setVideosSent(prev => prev + 1);
      setStatus('Connected');

      await FileSystem.deleteAsync(uri, { idempotent: true });
      addLog('🗑️ File deleted');
    } catch (error: any) {
      addLog(`❌ Upload failed: ${error.message}`);
      setStatus('Upload Error');
      try {
        await FileSystem.deleteAsync(uri, { idempotent: true });
      } catch {}
      if (error.message.includes('Network')) {
        Alert.alert('Network Error', 'Check your internet connection and backend URL.');
      }
    }
  };

  // Permission screen
  if (!cameraPermission?.granted || !micPermission?.granted) {
    return (
      <View style={styles.container}>
        <MaterialIcons name="videocam-off" size={64} color="#ef4444" />
        <Text style={styles.text}>Camera + Microphone permission needed</Text>
        <TouchableOpacity
          onPress={async () => {
            await requestCameraPermission();
            await requestMicPermission();
          }}
          style={styles.button}
        >
          <Text style={styles.buttonText}>Grant Permissions</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Camera */}
      <CameraView
        ref={cameraRef}
        facing={facing}
        mode="video"
        // enableAudio={true}
        onCameraReady={() => {
          setCameraReady(true);
          addLog('🎥 Camera ready');
        }}
        style={styles.camera}
      >
        {/* Status Bar */}
        <View style={styles.statusBar}>
          <View style={styles.statusItem}>
            <View
              style={[
                styles.dot,
                {
                  backgroundColor:
                    status === 'Connected' || status === 'Recording...'
                      ? '#22c55e'
                      : status === 'Uploading...' || status === 'Processing...'
                      ? '#f59e0b'
                      : status === 'Error' || status === 'Upload Error'
                      ? '#ef4444'
                      : '#64748b',
                },
              ]}
            />
            <Text style={styles.statusText}>{status}</Text>
          </View>

          <View style={styles.statusItem}>
            <Text style={styles.statusText}>📹 {videosSent} sent</Text>
          </View>
        </View>

        {/* Recording Indicator */}
        {isRecording && (
          <View style={styles.recordingBadge}>
            <View style={styles.recordingDot} />
            <Text style={styles.recordingText}>RECORDING</Text>
          </View>
        )}

        {/* Controls */}
        <View style={styles.controls}>
          {!isStreaming ? (
            <TouchableOpacity
              style={[styles.mainButton, { backgroundColor: '#22c55e' }]}
              onPress={startStreaming}
            >
              <MaterialIcons name="play-arrow" size={40} color="#fff" />
              <Text style={styles.mainButtonText}>Start Streaming</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.mainButton, { backgroundColor: '#ef4444' }]}
              onPress={stopStreaming}
            >
              <MaterialIcons name="stop" size={40} color="#fff" />
              <Text style={styles.mainButtonText}>Stop Streaming</Text>
            </TouchableOpacity>

          )}
          
           
       </View>

        {/* Flip Camera Button */}
  <TouchableOpacity
    onPress={() => setFacing(facing === 'front' ? 'back' : 'front')}
    style={styles.flipButton}
  >
    <MaterialIcons name="flip-camera-android" size={30} color="#fff" />
  </TouchableOpacity>
      </CameraView>

      {/* Debug Logs */}
      <View style={styles.logsContainer}>
        <Text style={styles.logsTitle}>Debug Logs:</Text>
        {logs.map((log, index) => (
          <Text key={index} style={styles.logText}>
            {log}
          </Text>
        ))}
      </View>

      {/* Footer */}
      <View style={styles.footer}>
        <Text style={styles.footerText}>
          Backend: {BACKEND_URL.includes('YOUR-NGROK') ? '⚠️ NOT SET' : '✅ SET'}
        </Text>
        <Text style={styles.footerSubText}>Chunk Duration: {CHUNK_DURATION}s</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  camera: { flex: 1 },
  statusBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 50 : 40,
    paddingBottom: 10,
  },
  statusItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
  },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 8 },
  statusText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  recordingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: 'rgba(239,68,68,0.9)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    marginTop: 10,
  },
  recordingDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#fff', marginRight: 8 },
  recordingText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  controls: { position: 'absolute', bottom: 150, left: 0, right: 0, alignItems: 'center' },
  mainButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 30,
    minWidth: 220,
    justifyContent: 'center',
  },
  mainButtonText: { color: '#fff', fontSize: 18, fontWeight: '700', marginLeft: 8 },
  logsContainer: { backgroundColor: 'rgba(0,0,0,0.9)', padding: 12, maxHeight: 120 },
  logsTitle: { color: '#f59e0b', fontSize: 12, fontWeight: '700', marginBottom: 4 },
  logText: { color: '#94a3b8', fontSize: 10, fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' },
  footer: {
    backgroundColor: 'rgba(0,0,0,0.9)',
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  footerText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  footerSubText: { color: '#64748b', fontSize: 11, marginTop: 2 },
  text: { color: '#fff', fontSize: 16, marginTop: 12 },
  button: { marginTop: 20, backgroundColor: '#22c55e', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 8 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  flipButton: {
  position: 'absolute',
  bottom: 60,
  right: 30,
  backgroundColor: 'rgba(0,0,0,0.5)',
  padding: 12,
  borderRadius: 30,
},
});
