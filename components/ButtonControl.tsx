import React, { ReactNode } from 'react'
import { Platform, TouchableNativeFeedback, TouchableHighlight, StyleSheet, GestureResponderEvent, StyleProp, ViewStyle } from 'react-native'

interface ButtonControlProps {
    onPress: (event: GestureResponderEvent) => void,
    children: ReactNode,
    // Applies to the iOS touchable view only; Android's touchable renders no view, so shape and layout come from the child
    iosStyle?: StyleProp<ViewStyle>
}

export const ButtonControl = (props: ButtonControlProps) => {
    return Platform.OS === 'android'
        ? <TouchableNativeFeedback onPress={props.onPress} style={styles.button} >{props.children}</TouchableNativeFeedback>
        : <TouchableHighlight onPress={props.onPress} style={[styles.button, props.iosStyle]}>{props.children}</TouchableHighlight>
}

const styles = StyleSheet.create({
    button: {
        zIndex: 2
    },
});