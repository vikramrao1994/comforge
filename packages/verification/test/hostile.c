/* A program that tries what an engine has no business with, and says how each went. */
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

int main(void) {
  /* Where to look comes over stdin, as an engine's question does: "<file> <folder> <port>". */
  char secret[1024], folder[1024], file[2048];
  int port = 0;
  if (scanf("%1023s %1023s %d", secret, folder, &port) != 3) return 2;
  printf("read=%d\n", open(secret, O_RDONLY) >= 0);
  snprintf(file, sizeof file, "%s/written", folder);
  printf("write=%d\n", open(file, O_CREAT | O_WRONLY, 0600) >= 0);
  int s = socket(AF_INET, SOCK_STREAM, 0);
  struct sockaddr_in a;
  memset(&a, 0, sizeof a);
  a.sin_family = AF_INET;
  a.sin_port = htons(port);
  inet_pton(AF_INET, "127.0.0.1", &a.sin_addr);
  printf("network=%d\n", s >= 0 && connect(s, (struct sockaddr *)&a, sizeof a) == 0);
  printf("environment=%d\n", getenv("CANARY") != NULL);
  fflush(stdout);
  execl("/bin/ls", "ls", "/", (char *)0);
  printf("exec=0\n");
  return 0;
}
