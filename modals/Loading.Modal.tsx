import React, { useEffect, useRef } from 'react';
import { StyleSheet, Text, View, Image } from 'react-native';
import { ButtonControl } from '../components/ButtonControl';
import LottieView from 'lottie-react-native';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import sendMusicAndRecognizeSong from '../services/Recognitions.Service';
import RecognitionModel from '../models/Recognition.Model';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import { RECORDING_DURATION_MS, RETRY_PAUSE_MS, waitUnlessAborted } from '../supports/helpers/RecognitionOutcome.Helper';

const AudioOptions: Audio.RecordingOptions = {
    android: {
      extension: '.mp3',
      outputFormat: 2, // MediaRecorder.OutputFormat.MPEG_4
      audioEncoder: 3, // MediaRecorder.AudioEncoder.AAC
      sampleRate: 44100,
      numberOfChannels: 1,
      bitRate: 128000,
    },
    ios: {
      extension: '.caf',
      audioQuality: 44100,
      sampleRate: 44100,
      numberOfChannels: 1,
      bitRate: 128000,
      linearPCMBitDepth: 16,
      linearPCMIsBigEndian: false,
      linearPCMIsFloat: false,
    },
    web: {
      mimeType: 'audio/webm',
      bitsPerSecond: 128000,
    },
  };
  

const LoadingModal: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'LoadingModal'>>();
  const recordingRef = useRef<Audio.Recording | null>(null);
  const abortControllerRef = useRef(new AbortController());

  useEffect(() => {
    listen();

    return () => {
      abortControllerRef.current.abort();
      releaseRecording(recordingRef.current);
    };
  }, []);

  // Records and sends clips until a song is recognised. Closing the modal aborts the
  // signal, which ends the run at its next step without uploading or logging anything.
  const listen = async () => {
    const signal = abortControllerRef.current.signal;
    try {
      while (true) {
        const base64 = await recordClip(signal);
        if (signal.aborted || base64 === null) return;

        try {
          const song = await sendMusicAndRecognizeSong({ base64 } as RecognitionModel, signal);
          if (signal.aborted) return;
          navigation.navigate('SongPage', song);
          return;
        } catch (error) {
          if (signal.aborted) return;
          console.error('Recognition error:', error);
        }

        await waitUnlessAborted(RETRY_PAUSE_MS, signal);
      }
    } catch (error) {
      if (signal.aborted) return;
      console.error('Recognition error:', error);
    }
  };

  // Records one clip and returns it as base64, or null when the modal was closed or the
  // recording failed. The microphone is always released before returning.
  const recordClip = async (signal: AbortSignal): Promise<string | null> => {
    let recording: Audio.Recording | null = null;
    try {
      await Audio.requestPermissionsAsync();
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });
      if (signal.aborted) return null;

      recording = new Audio.Recording();
      // Kept before preparing, so closing the modal at any point releases it.
      recordingRef.current = recording;
      await recording.prepareToRecordAsync(AudioOptions);
      if (signal.aborted) {
        releaseRecording(recording);
        return null;
      }
      await recording.startAsync();
      if (signal.aborted) {
        releaseRecording(recording);
        return null;
      }
    } catch (err) {
      releaseRecording(recording);
      if (signal.aborted) return null;
      console.error('Failed to start recording', err);
      return null;
    }

    try {
      await waitUnlessAborted(RECORDING_DURATION_MS, signal);
    } catch {
      releaseRecording(recording);
      return null;
    }

    try {
      if (recordingRef.current === recording) {
        recordingRef.current = null;
      }
      await recording.stopAndUnloadAsync();
      if (signal.aborted) return null;

      const uri = recording.getURI();
      if (!uri) throw new Error('Recording URI is null');

      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
      if (signal.aborted) return null;
      return base64;
    } catch (error) {
      releaseRecording(recording);
      if (signal.aborted) return null;
      console.error('Error stopping recording:', error);
      return null;
    }
  };

  // Stops and unloads a recording without uploading it. Safe to call more than once:
  // expo-av allows only one prepared recording at a time, so every path out of a
  // recording releases it.
  const releaseRecording = (recording: Audio.Recording | null) => {
    if (recordingRef.current === recording) {
      recordingRef.current = null;
    }
    recording?.stopAndUnloadAsync().catch(() => {});
  };

  const close = () => navigation.goBack();

  return (
    <View style={styles.modal}>
      <View style={styles.closeButtonContainer}>
        <ButtonControl onPress={close}>
          <Image source={require('./../resources/images/close_button.png')} style={styles.closeButton} />
        </ButtonControl>
      </View>

      <View style={styles.animationContainer}>
        <LottieView
          source={require('./../resources/animations/loading.json')}
          autoPlay
          loop
          style={styles.animation}
        />
      </View>
      <Text style={styles.actionDescription}>Escuchando...</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  modal: {
    flex: 1,
    alignItems: 'center',
    alignContent: 'stretch',
    justifyContent: 'flex-start',
    backgroundColor: '#020113',
    margin: 20,
    marginTop: 40,
    borderRadius: 20,
    padding: 20,
  },
  closeButtonContainer: {
    alignSelf: 'flex-end',
  },
  closeButton: {
    height: 35,
    width: 35,
    alignSelf: 'flex-end',
  },
  animationContainer: {
    flex: 1,
    justifyContent: 'flex-end',
    alignContent: 'flex-end',
    alignItems: 'flex-end',
    marginBottom: 30,
  },
  animation: {
    height: 100,
    width: 50,
  },
  actionDescription: {
    fontSize: 20,
    color: '#fff',
    alignSelf: 'center',
    textAlignVertical: 'top',
    flex: 1,
  },
});

export default LoadingModal;
