#import <Foundation/Foundation.h>

@interface AccountsService : NSObject
+ (instancetype)shared;
- (void)loadAccounts;
@end
