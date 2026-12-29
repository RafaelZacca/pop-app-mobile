import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, Image } from 'react-native';
import { ButtonControl } from '../components/ButtonControl';
import LottieView from 'lottie-react-native';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system';
import * as Crypto from 'expo-crypto';
import sendMusicAndRecognizeSong from '../services/Recognitions.Service';
import RecognitionModel from '../models/Recognition.Model';
import SongModel from '../models/Song.Model';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../types';
import {
  type ClipRecorder,
  type ListenRunEffects,
  type ListenMemory,
  type ListenSession,
  type RecognitionFailureKind,
  createListenSessionChain,
  runListen,
  waitUnlessAborted,
} from '../supports/helpers/RecognitionOutcome.Helper';
import { authenticate } from '../supports/helpers/Authentication.Helper';
import { isRecognizedSong } from '../supports/helpers/SongResponse.Helper';
import { RecognitionErrors } from '../supports/constants/RecognitionErrors.Constant';
import { t } from '../supports/helpers/Translation.Helper';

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
  

// The microphone, as the listen run uses it (see runListen).
const clipRecorder: ClipRecorder = {
  requestPermission: async () => {
    const permission = await Audio.requestPermissionsAsync();
    return permission.granted;
  },
  setAudioMode: () =>
    Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    }),
  createRecording: () => {
    const recording = new Audio.Recording();
    return {
      prepare: async () => {
        await recording.prepareToRecordAsync(AudioOptions);
      },
      start: async () => {
        await recording.startAsync();
      },
      stopAndUnload: async () => {
        await recording.stopAndUnloadAsync();
      },
      readBase64: () => {
        const uri = recording.getURI();
        if (!uri) throw new Error('Recording URI is null');
        return FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
      },
    };
  },
};

// Links each Loading modal's listen session to the one before it, across close and reopen.
const listenSessions = createListenSessionChain();

const LoadingModal: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'LoadingModal'>>();
  const sessionRef = useRef<ListenSession | null>(null);
  const [failure, setFailure] = useState<RecognitionFailureKind | null>(null);

  useEffect(() => {
    // Each run of this effect gets its own session and abort signal: Fast Refresh re-runs
    // effects but keeps refs. The new session waits up to 5 s for the previous modal's
    // session (or this mount's, after Fast Refresh) to release the microphone before it
    // records. The upload Reintentar resends belongs to this effect run; the cleanup drops it on close.
    const memory: ListenMemory = { kept: null };
    const session = listenSessions.next((signal) => runListen(effects, signal, memory), sessionRef.current);
    sessionRef.current = session;
    session.listen();

    // Ending the session ends its run, which releases the recording in progress. The chain
    // keeps the ended session until the next modal opens, so the kept upload is dropped here.
    return () => {
      session.end();
      memory.kept = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one listen session per mount; effects is rebuilt on every render, so listing it would restart recording
  }, []);

  const effects: ListenRunEffects<SongModel> = {
    record: clipRecorder,
    upload: (base64, key, signal) => sendMusicAndRecognizeSong({ base64 } as RecognitionModel, key, signal),
    createKey: () => Crypto.randomUUID(),
    isSong: isRecognizedSong,
    authenticate: (signal) => authenticate(signal),
    wait: waitUnlessAborted,
    // The modal gives its place to the song, so going back from SongPage lands on Home.
    navigate: (song) => navigation.replace('SongPage', song),
    setFailure,
    log: {
      retry: (line) => {
        if (__DEV__) console.log(line);
      },
      stop: (line) => console.warn(line),
    },
  };

  const close = () => navigation.goBack();

  const retry = () => {
    sessionRef.current?.listen();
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
          <Text style={styles.actionDescription}>{t('listening.inProgress')}</Text>
        </>
      ) : (
        <View style={styles.errorContainer}>
          <Text style={styles.errorTitle}>{t(errorCopy.title)}</Text>
          <Text style={styles.errorMessage}>{t(errorCopy.message)}</Text>
          <View style={styles.retryButtonContainer}>
            <ButtonControl onPress={retry} iosStyle={styles.retryTouchable}>
              <View style={styles.retryButton}>
                <Text style={styles.retryButtonText}>{t('errors.retry')}</Text>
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
