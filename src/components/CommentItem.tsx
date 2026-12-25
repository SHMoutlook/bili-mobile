import React from 'react';
import { View, Text, Image, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme';
import type { Reply } from '../api/bilibili';
import { decodeHtml, formatCount, timeAgo } from '../utils/format';

export interface CommentItemProps {
  reply: Reply;
  /** 点击「共 N 条回复」/子回复预览区时触发，进入楼中楼回复页 */
  onPressReplies?: () => void;
}

export default function CommentItem({ reply, onPressReplies }: CommentItemProps) {
  const subs = reply.replies ?? [];
  return (
    <View style={styles.comment}>
      <Image source={{ uri: reply.member.avatar }} style={styles.commentAvatar} />
      <View style={styles.commentBody}>
        <View style={styles.commentNameRow}>
          <Text style={styles.commentName} numberOfLines={1}>
            {reply.member.uname}
          </Text>
          <View style={styles.levelTag}>
            <Text style={styles.levelTagText}>Lv{reply.member.level}</Text>
          </View>
        </View>
        <Text style={styles.commentText}>{decodeHtml(reply.content.message)}</Text>
        <View style={styles.commentMeta}>
          <Text style={styles.commentTime}>{timeAgo(reply.ctime)}</Text>
          <View style={styles.commentLike}>
            <Ionicons name="thumbs-up-outline" size={12} color={colors.faint} />
            <Text style={styles.commentLikeText}>{formatCount(reply.like)}</Text>
          </View>
        </View>

        {subs.length > 0 && (
          <Pressable onPress={onPressReplies} disabled={!onPressReplies}>
            {subs.slice(0, 2).map((sub) => (
              <View key={sub.rpid} style={styles.subComment}>
                <Image source={{ uri: sub.member.avatar }} style={styles.subAvatar} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.subName} numberOfLines={1}>
                    {sub.member.uname}
                  </Text>
                  <Text style={styles.subText}>{decodeHtml(sub.content.message)}</Text>
                  <Text style={styles.commentTime}>{timeAgo(sub.ctime)}</Text>
                </View>
              </View>
            ))}
            {reply.rcount > 2 && (
              <Text style={styles.moreReplies}>共 {reply.rcount} 条回复 ›</Text>
            )}
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  comment: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 10 },
  commentAvatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.cardAlt },
  commentBody: { flex: 1, marginLeft: 10 },
  commentNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  commentName: { color: colors.sub, fontSize: 12, fontWeight: '600' },
  levelTag: {
    backgroundColor: colors.cardAlt,
    borderRadius: 3,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  levelTagText: { color: colors.faint, fontSize: 9 },
  commentText: { color: colors.text, fontSize: 13, lineHeight: 19, marginTop: 4 },
  commentMeta: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 6 },
  commentTime: { color: colors.faint, fontSize: 10 },
  commentLike: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  commentLikeText: { color: colors.faint, fontSize: 10 },
  subComment: {
    flexDirection: 'row',
    marginTop: 8,
    backgroundColor: colors.cardAlt,
    borderRadius: 6,
    padding: 8,
  },
  subAvatar: { width: 20, height: 20, borderRadius: 10, marginRight: 8 },
  subName: { color: colors.sub, fontSize: 11, fontWeight: '600' },
  subText: { color: colors.text, fontSize: 12, lineHeight: 17, marginTop: 2 },
  moreReplies: { color: colors.blue, fontSize: 11, marginTop: 8 },
});
