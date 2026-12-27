-- A learning family must opt in. A missing row grants no publishing rights.
CREATE TABLE IF NOT EXISTS room_share_policy (
 account_key VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL COMMENT '房间所属账号',
 enabled BOOLEAN NOT NULL DEFAULT FALSE COMMENT '是否允许向好友发布作品',
 updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '家长最近调整时间',
 PRIMARY KEY (account_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='家长授权好友分享，默认关闭';

-- No author or attachment is retained. A retired link cannot resolve to a new work.
CREATE TABLE IF NOT EXISTS room_retired_codes (
 design_code VARCHAR(25) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '不再分配的分享编号',
 PRIMARY KEY (design_code)
) ENGINE=InnoDB COMMENT='已撤销装修码，避免再次分配';

-- Brief barrier for late pre-erasure requests; never keep a child id or credentials here.
CREATE TABLE IF NOT EXISTS room_erasure_guards (
 key_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '已删除对象的短期摘要',
 until_at DATETIME(3) NOT NULL COMMENT '阻止迟到写入的截止时间',
 PRIMARY KEY (key_digest), KEY ix_erasure_end(until_at)
) ENGINE=InnoDB COMMENT='短期防回写标识，过期自动清理';

INSERT INTO sys_schema_migrations(version,description)
VALUES('1.6.6','监护人分享设置、装修码撤销与删除防回写')
ON DUPLICATE KEY UPDATE description=VALUES(description);
