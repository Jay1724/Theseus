#import "AccountsViewController.h"
#import "AccountsService.h"

@implementation AccountsViewController
- (void)viewDidLoad {
    [super viewDidLoad];
    [[AccountsService shared] loadAccounts];
}
@end
