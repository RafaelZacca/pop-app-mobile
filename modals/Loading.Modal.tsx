import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, Image } from 'react-native';
import { ButtonControl } from '../components/ButtonControl';
import LottieView from 'lottie-react-native';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import sendMusicAndRecognizeSong from '../services/Recognitions.Service';
import RecognitionModel from '../models/Recognition.Model';
import SongModel from '../models/Song.Model';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import {
  RECORDING_DURATION_MS,
  RETRY_PAUSE_MS,
  type RecognitionFailure,
  type RecognitionFailureKind,
  classifyRecognitionError,
  describeErrorName,
  formatAttemptFailedLine,
  formatRecordingStoppedLine,
  formatStoppedLine,
  nextStep,
  waitUnlessAborted,
} from '../supports/helpers/RecognitionOutcome.Helper';
import { authenticate } from '../supports/helpers/Authentication.Helper';
import { RecognitionErrors, RETRY_BUTTON_LABEL } from '../supports/constants/RecognitionErrors.Constant';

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
  

type RecordedClip = { base64: string };
type RecordingFailure = { kind: RecognitionFailureKind; reason: string };
type SendResult = { song: SongModel } | { failure: RecognitionFailure };

const LoadingModal: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'LoadingModal'>>();
  const recordingRef = useRef<Audio.Recording | null>(null);
  const abortControllerRef = useRef(new AbortController());
  const listeningRef = useRef(false);
  const [failure, setFailure] = useState<RecognitionFailureKind | null>(null);

  useEffect(() => {
    listen();

    return () => {
      abortControllerRef.current.abort();
      releaseRecording(recordingRef.current);
    };
  }, []);

  // One listen run: records and sends clips until a song is recognised or a failure ends
  // the run (see nextStep). Closing the modal aborts the signal, which ends the run at its
  // next step without uploading, logging or changing state.
  const listen = async () => {
    if (listeningRef.current) return;
    listeningRef.current = true;
    setFailure(null);

    const signal = abortControllerRef.current.signal;
    let attempt = 1;
    let sessionRenewed = false;
    try {
      while (true) {
        const clip = await recordClip(signal);
        if (signal.aborted || clip === null) return;
        if ('reason' in clip) {
          console.warn(formatRecordingStoppedLine(attempt, clip.reason));
          setFailure(clip.kind);
          return;
        }

        let result = await sendRecording(clip.base64, signal);
        if (signal.aborted) return;
        if ('failure' in result && nextStep(result.failure.kind, attempt, sessionRenewed) === 'renewSession') {
          // The session was rejected: sign in again once in this run and resend the same
          // recording, without recording again and without using up an attempt.
          if (__DEV__) {
            console.log(formatAttemptFailedLine(attempt, result.failure.description, 'renewSession'));
          }
          await authenticate(signal);
          if (signal.aborted) return;
          sessionRenewed = true;
          result = await sendRecording(clip.base64, signal);
          if (signal.aborted) return;
        }
        if ('song' in result) {
          navigation.navigate('SongPage', result.song);
          return;
        }

        const step = nextStep(result.failure.kind, attempt, sessionRenewed);
        if (step !== 'listenAgain') {
          console.warn(formatStoppedLine(attempt, result.failure.description));
          setFailure(result.failure.kind);
          return;
        }

        if (__DEV__) {
          console.log(formatAttemptFailedLine(attempt, result.failure.description, step));
        }
        await waitUnlessAborted(RETRY_PAUSE_MS, signal);
        attempt++;
      }
    } catch (error) {
      if (signal.aborted) return;
      console.warn(formatStoppedLine(attempt, classifyRecognitionError(error).description));
      setFailure('other');
    } finally {
      listeningRef.current = false;
    }
  };

  // Records one clip. A denied permission or a recording that can't start is a microphone
  // failure; a finished recording that can't be read is any other failure. Returns null
  // when the modal was closed. The microphone is always released before returning.
  const recordClip = async (signal: AbortSignal): Promise<RecordedClip | RecordingFailure | null> => {
    let recording: Audio.Recording | null = null;
    try {
      const permission = await Audio.requestPermissionsAsync();
      if (signal.aborted) return null;
      if (!permission.granted) {
        return { kind: 'microphone', reason: 'microphone permission denied' };
      }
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
    } catch (error) {
      releaseRecording(recording);
      if (signal.aborted) return null;
      return { kind: 'microphone', reason: 'recording could not start (' + describeErrorName(error) + ')' };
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
      return { base64 };
    } catch (error) {
      releaseRecording(recording);
      if (signal.aborted) return null;
      return { kind: 'other', reason: 'recording could not be read (' + describeErrorName(error) + ')' };
    }
  };

  const sendRecording = async (base64: string, signal: AbortSignal): Promise<SendResult> => {
    try {
      const song = await sendMusicAndRecognizeSong({ base64 } as RecognitionModel, signal);
      return { song };
    } catch (error) {
      return { failure: classifyRecognitionError(error) };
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

  const retry = () => {
    listen();
  };

  const errorCopy = failure === null ? null : RecognitionErrors[failure];

  return (
    <View style={styles.modal}>
      <View style={styles.closeButtonContainer}>
        <ButtonControl onPress={close}>
          <Image source={require('./../resources/images/close_button.png')} style={styles.closeButton} />
        </ButtonControl>
      </View>

      {errorCopy === null ? (
        <>
          <View style={styles.animationContainer}>
            <LottieView
              source={require('./../resources/animations/loading.json')}
              autoPlay
              loop
              style={styles.animation}
            />
          </View>
          <Text style={styles.actionDescription}>Escuchando...</Text>
        </>
      ) : (
        <View style={styles.errorContainer}>
          <Text style={styles.errorTitle}>{errorCopy.title}</Text>
          <Text style={styles.errorMessage}>{errorCopy.message}</Text>
          <View style={styles.retryButtonContainer}>
            <ButtonControl onPress={retry} iosStyle={styles.retryTouchable}>
              <View style={styles.retryButton}>
                <Text style={styles.retryButtonText}>{RETRY_BUTTON_LABEL}</Text>
              </View>
            </ButtonControl>
          </View>
        </View>
      )}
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
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  errorTitle: {
    fontSize: 20,
    color: '#fff',
    textAlign: 'center',
  },
  errorMessage: {
    fontSize: 16,
    color: '#C1C2F9',
    textAlign: 'center',
    marginTop: 10,
  },
  retryButtonContainer: {
    marginTop: 30,
  },
  retryTouchable: {
    borderRadius: 22.5,
  },
  retryButton: {
    width: 170,
    backgroundColor: '#F1304D',
    height: 45,
    borderRadius: 22.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  retryButtonText: {
    color: '#fff',
    fontSize: 20,
    textAlign: 'center',
  },
});

export default LoadingModal;
