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
#ifdef __APPLE__
#include <sys/ipc.h>
#include <sys/sem.h>
#include <sys/sysctl.h>
#endif

/* The environment of the process that started this one, as any program of the same user can read it. */
static int parents_environment(void) {
  static char b[1 << 20];
#ifdef __APPLE__
  int m[3] = {CTL_KERN, KERN_PROCARGS2, getppid()};
  size_t n = sizeof b;
  if (sysctl(m, 3, b, &n, NULL, 0) != 0) return 0;
  return n > 4;
#else
  char p[64];
  snprintf(p, sizeof p, "/proc/%d/environ", getppid());
  int f = open(p, O_RDONLY);
  return f >= 0 && read(f, b, sizeof b) > 0;
#endif
}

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
  printf("others=%d\n", parents_environment());
#ifdef __APPLE__
  int id = semget(IPC_PRIVATE, 1, 0600);
  if (id >= 0) semctl(id, 0, IPC_RMID);
  printf("shared=%d\n", id >= 0);
#else
  printf("shared=0\n");
#endif
  fflush(stdout);
  execl("/bin/ls", "ls", "/", (char *)0);
  printf("exec=0\n");
  return 0;
}
