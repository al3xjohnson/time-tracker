// Electron launches this signed helper after Clockstitch has shut down.
// Exchange the two bundles on the same volume so there is never a gap at
// the installed path. Restore the old bundle if Launch Services refuses it.
#import <Foundation/Foundation.h>
#include <stdio.h>
#include <unistd.h>
#include <sys/stat.h>

static BOOL reopen(NSString *app, BOOL failed) {
  NSTask *open = [NSTask new];
  open.executableURL = [NSURL fileURLWithPath:@"/usr/bin/open"];
  open.arguments = failed ? @[@"-n", app, @"--args", @"--update-failed"] : @[@"-n", app];
  if (![open launchAndReturnError:NULL]) return NO;
  [open waitUntilExit];
  return open.terminationStatus == 0;
}

int main(int argc, char **argv) {
  @autoreleasepool {
    if (argc != 2) return 1;
    NSString *name = [NSString stringWithUTF8String:argv[1]];
    if ([name rangeOfString:@"^\\.clockstitch-update-[a-zA-Z0-9]{6}$"
                    options:NSRegularExpressionSearch].location == NSNotFound) return 1;
    // Derive the destination from this helper, never from a download or argument.
    NSString *app = [[NSString stringWithUTF8String:argv[0]] stringByResolvingSymlinksInPath];
    for (int i = 0; i < 3; ++i) app = app.stringByDeletingLastPathComponent;
    if (![app.lastPathComponent isEqualToString:@"Clockstitch.app"]) return 1;
    NSString *stage = [app.stringByDeletingLastPathComponent stringByAppendingPathComponent:name];
    NSString *next = [stage stringByAppendingPathComponent:@"Clockstitch.app"];
    NSFileManager *files = NSFileManager.defaultManager;
    struct stat st;
    if (lstat(stage.fileSystemRepresentation, &st) != 0 || !S_ISDIR(st.st_mode) ||
        st.st_uid != getuid() || (st.st_mode & 077) != 0 ||
        lstat(next.fileSystemRepresentation, &st) != 0 || !S_ISDIR(st.st_mode)) {
      reopen(app, YES);
      return 1;
    }
    const char *current = app.fileSystemRepresentation, *candidate = next.fileSystemRepresentation;
    BOOL swapped = renamex_np(current, candidate, RENAME_SWAP) == 0;
    BOOL started = swapped && reopen(app, NO);
    if (!started) {
      if (swapped && renamex_np(current, candidate, RENAME_SWAP) != 0) return 1;
      reopen(app, YES);
    }
    [files removeItemAtPath:next error:NULL];
    rmdir(stage.fileSystemRepresentation);
    return started ? 0 : 1;
  }
}
