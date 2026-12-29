#pragma once
#define QUEST_PORT 39862
#define QUEST_HOME "http://127.0.0.1:39862/"
enum {
  QUEST_FILES_OK=1,
  QUEST_FILES_ERROR=0,
  QUEST_FILES_BUSY=-1,
  QUEST_FILES_MISSING=-2
};
int startFiles(const char *path);
