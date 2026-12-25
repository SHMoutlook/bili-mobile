import React from 'react';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme';

export function LoadingFooter({ text = '加载中…' }: { text?: string }) {
  return (
    <View style={styles.footer}>
      <ActivityIndicator size="small" color={colors.accent} />
      <Text style={styles.footerText}>{text}</Text>
    </View>
  );
}

export function FooterHint({ text }: { text: string }) {
  return (
    <View style={styles.footer}>
      <Text style={styles.footerText}>{text}</Text>
    </View>
  );
}

export function EmptyState({
  icon = 'cloud-offline-outline',
  title,
  desc,
}: {
  icon?: any;
  title: string;
  desc?: string;
}) {
  return (
    <View style={styles.empty}>
      <Ionicons name={icon} size={54} color={colors.faint} />
      <Text style={styles.emptyTitle}>{title}</Text>
      {!!desc && <Text style={styles.emptyDesc}>{desc}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 18,
    gap: 6,
  },
  footerText: {
    color: colors.faint,
    fontSize: 12,
  },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 80,
    paddingHorizontal: 32,
  },
  emptyTitle: {
    color: colors.sub,
    fontSize: 15,
    marginTop: 12,
  },
  emptyDesc: {
    color: colors.faint,
    fontSize: 12,
    marginTop: 6,
    textAlign: 'center',
  },
});
