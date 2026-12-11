CREATE TABLE IF NOT EXISTS room_learning_sync (
  account_key VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL COMMENT '学习孩子对应的小屋账号',
  credit_cursor INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '已与小屋余额一起提交的学习积分流水位置',
  PRIMARY KEY (account_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


CREATE TABLE IF NOT EXISTS room_chat_policy (
  account_key VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL COMMENT '学习孩子对应的小屋账号',
  enabled BOOLEAN NOT NULL DEFAULT FALSE COMMENT '家长是否授权私聊',
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '授权更新时间 UTC',
  PRIMARY KEY (account_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS room_chat_reports (
  reporter_key VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL COMMENT '消息接收人和举报提交人',
  message_id BIGINT UNSIGNED NOT NULL COMMENT '对应的原消息编号',
  reason ENUM('harassment','privacy','other') NOT NULL COMMENT '不友善、索要隐私或其他',
  state ENUM('pending','reviewed','dismissed') NOT NULL DEFAULT 'pending' COMMENT '待处理、已处理、已结案',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '举报提交时间 UTC',
  PRIMARY KEY (reporter_key, message_id),
  KEY pending_chats (state, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
